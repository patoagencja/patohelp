"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { notifyAgencyOfDecision } from "@/lib/approvals/notify";
import {
  ALLOWED_MIME,
  APPROVALS_BUCKET,
  APPROVALS_MIGRATION,
  MAX_BYTES,
  buildStoragePath,
  decide,
  formatBytes,
  isApprovalStatus,
  parseStoragePath,
  validateUploadFile,
  validateUploadMeta,
} from "@/lib/approvals/rules";
import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { requireAgencyClientAccess, requireClientEditor, type GuardFailure } from "@/lib/integrations/guard";
import { isMissingTableError } from "@/lib/shop/parse";
import { createAdminClient } from "@/lib/supabase/admin";

// "Do akceptacji". Files never pass through a Server Action (Vercel caps a
// request body at 4.5 MB; a video may be 50 MB): the agency's browser asks
// for a signed upload URL here, sends the file straight to the private
// bucket, then asks here again to check what actually landed and record it.
// Every write uses the service role after a guard - the table has no write
// policies (migration 0050).

type Fail = { ok: false; error: string };

const NEEDS_MIGRATION = `Funkcja wymaga aktualizacji bazy (migracja ${APPROVALS_MIGRATION}).`;

function guardError(g: GuardFailure): Fail {
  if (g.status === 401) return { ok: false, error: "Sesja wygasła - zaloguj się ponownie." };
  if (g.status === 404) return { ok: false, error: "Nie znaleziono klienta." };
  return { ok: false, error: "Brak uprawnień do tej akcji." };
}

const admin = () => createAdminClient() as unknown as SupabaseClient;

const Slug = z.string().min(1).max(100);
const Meta = z.object({
  title: z.string().max(1000),
  caption: z.string().max(10_000).optional().nullable(),
  placement: z.string().max(40).optional().nullable(),
  batchName: z.string().max(1000).optional().nullable(),
});

// ------------------------------------------------------------------ upload

const PrepareInput = z.object({
  clientSlug: Slug,
  batchId: z.string().uuid().optional().nullable(),
  file: z.object({ name: z.string().min(1).max(255), type: z.string().max(120), size: z.number() }),
  meta: Meta,
});

export type PrepareResult =
  | { ok: true; batchId: string; path: string; signedUrl: string; mime: string }
  | Fail;

/**
 * Step 1 (agency): check the file and its fields, then hand out a signed
 * upload URL for a fresh path in the client's folder. The first file of a
 * zestaw gets a new batch id; the form sends it back with the rest.
 */
export async function prepareCreativeUpload(input: z.input<typeof PrepareInput>): Promise<PrepareResult> {
  const parsed = PrepareInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane pliku." };
  const { clientSlug, file, meta } = parsed.data;

  const guard = await requireAgencyClientAccess(clientSlug);
  if (!guard.ok) return guardError(guard);

  const checked = validateUploadFile(file);
  if (!checked.ok) return checked;
  const fields = validateUploadMeta(meta);
  if (!fields.ok) return fields;

  const db = admin();
  // Before any bytes move: without the table the file would land nowhere.
  const probe = await db.from("creative_approvals").select("id").limit(1);
  if (probe.error) {
    if (isMissingTableError(probe.error)) return { ok: false, error: NEEDS_MIGRATION };
    return { ok: false, error: "Nie udało się przygotować wysyłki. Spróbuj ponownie." };
  }

  const batchId = parsed.data.batchId?.toLowerCase() ?? randomUUID();
  const path = buildStoragePath(guard.clientId, batchId, randomUUID(), checked.value.ext);
  const { data, error } = await db.storage.from(APPROVALS_BUCKET).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) {
    console.error("[approvals] signed upload url failed", error?.message);
    const missingBucket = /bucket not found/i.test(error?.message ?? "");
    return {
      ok: false,
      error: missingBucket ? NEEDS_MIGRATION : "Nie udało się przygotować wysyłki. Spróbuj ponownie.",
    };
  }
  return { ok: true, batchId, path, signedUrl: data.signedUrl, mime: checked.value.mime };
}

const FinalizeInput = z.object({
  clientSlug: Slug,
  path: z.string().min(1).max(300),
  meta: Meta,
});

export type FinalizeResult = { ok: true; id: string } | Fail;

/**
 * Step 2 (agency): the file is in the bucket - read what really arrived
 * (size and type as Storage saw them, not as the browser claimed), enforce
 * the limits again and save the row. A file that fails is deleted.
 */
export async function finalizeCreativeUpload(input: z.input<typeof FinalizeInput>): Promise<FinalizeResult> {
  const parsed = FinalizeInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane pliku." };
  const { clientSlug, path, meta } = parsed.data;

  const guard = await requireAgencyClientAccess(clientSlug);
  if (!guard.ok) return guardError(guard);

  const parts = parseStoragePath(path);
  if (!parts || parts.clientId !== guard.clientId.toLowerCase()) {
    return { ok: false, error: "Nieprawidłowa ścieżka pliku." };
  }
  const fields = validateUploadMeta(meta);
  if (!fields.ok) return fields;

  const db = admin();
  const bucket = db.storage.from(APPROVALS_BUCKET);
  const discard = async () => {
    await bucket.remove([path]).catch(() => undefined);
  };

  const info = await bucket.info(path);
  if (info.error || !info.data) {
    return { ok: false, error: "Plik nie dotarł na serwer. Spróbuj wysłać go ponownie." };
  }
  // info() answers in camelCase at runtime; the older snake_case and the
  // list()-style metadata are read too.
  const raw = info.data as unknown as {
    size?: number;
    contentType?: string;
    content_type?: string;
    metadata?: { size?: number; mimetype?: string };
  };
  const size = Number(raw.size ?? raw.metadata?.size ?? 0);
  const mime = String(raw.contentType ?? raw.content_type ?? raw.metadata?.mimetype ?? "").toLowerCase();
  const allowed = ALLOWED_MIME[mime];
  if (!allowed || allowed.ext !== parts.ext) {
    await discard();
    return { ok: false, error: "Ten format nie jest obsługiwany." };
  }
  if (!(size > 0) || size > MAX_BYTES[allowed.kind]) {
    await discard();
    return {
      ok: false,
      error: `Plik jest za duży - ${allowed.kind === "video" ? "film" : "grafika"} może mieć najwyżej ${formatBytes(MAX_BYTES[allowed.kind])}.`,
    };
  }

  const { data, error } = await db
    .from("creative_approvals")
    .insert({
      client_id: guard.clientId,
      batch_id: parts.batchId,
      batch_name: fields.value.batchName,
      title: fields.value.title,
      caption: fields.value.caption,
      placement: fields.value.placement,
      storage_path: path,
      mime_type: mime,
      size_bytes: size,
      created_by: guard.user.id,
    })
    .select("id")
    .single();
  if (error) {
    // Sent twice (a retry after a lost answer): the first row stands.
    if (error.code === "23505") {
      const existing = await db.from("creative_approvals").select("id").eq("storage_path", path).maybeSingle();
      if (existing.data?.id) return { ok: true, id: String(existing.data.id) };
    }
    console.error("[approvals] insert failed", error.message);
    await discard();
    return { ok: false, error: isMissingTableError(error) ? NEEDS_MIGRATION : "Nie udało się zapisać projektu." };
  }
  return { ok: true, id: String(data.id) };
}

// ---------------------------------------------------------------- decision

const DecideInput = z.object({
  clientSlug: Slug,
  id: z.string().uuid(),
  decision: z.enum(["approved", "changes_requested"]),
  comment: z.string().max(10_000).optional().nullable(),
});

export type DecideResult = { ok: true; notified: boolean } | Fail;

/**
 * The client's "Akceptuję" / "Poprawki". Only the client's own users decide
 * (password-link viewers included); agency users see the status. The write
 * only lands on a row that is still pending, so two people clicking at once
 * can't overwrite each other.
 */
export async function decideCreative(input: z.input<typeof DecideInput>): Promise<DecideResult> {
  const parsed = DecideInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const { clientSlug, id, decision, comment } = parsed.data;

  const guard = await requireClientEditor(clientSlug);
  if (!guard.ok) return guardError(guard);
  if (guard.role !== "client") {
    return { ok: false, error: "Decyzję podejmuje klient - jako agencja widzisz status i uwagi." };
  }

  const db = admin();
  const { data: row, error } = await db
    .from("creative_approvals")
    .select("id, status, title, batch_name")
    .eq("id", id)
    .eq("client_id", guard.clientId)
    .maybeSingle();
  if (error) return { ok: false, error: isMissingTableError(error) ? NEEDS_MIGRATION : "Nie udało się zapisać decyzji." };
  if (!row || !isApprovalStatus(row.status)) return { ok: false, error: "Nie znaleziono projektu." };

  const next = decide(row.status, decision, comment ?? "");
  if (!next.ok) return next;

  const { data: updated, error: updateError } = await db
    .from("creative_approvals")
    .update({
      status: next.value.status,
      comment: next.value.comment,
      decided_by: guard.user.id,
      decided_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("client_id", guard.clientId)
    .eq("status", "pending")
    .select("id");
  if (updateError) {
    console.error("[approvals] decision failed", updateError.message);
    return { ok: false, error: "Nie udało się zapisać decyzji. Spróbuj ponownie." };
  }
  if (!updated?.length) return { ok: false, error: "Ten projekt ma już decyzję - odśwież stronę." };

  const { data: client } = await db.from("clients").select("name").eq("id", guard.clientId).maybeSingle();
  const notified = await notifyAgencyOfDecision(db, {
    clientId: guard.clientId,
    clientName: (client?.name as string | undefined) ?? guard.clientSlug,
    clientSlug: guard.clientSlug,
    title: String(row.title),
    batchName: (row.batch_name as string | null) ?? null,
    decision: next.value.status,
    comment: next.value.comment,
    decidedBy: isShareViewerEmail(guard.user.email) ? "Link z hasłem" : guard.user.email ?? null,
  });

  // The layout too: the nav badge counts what still waits.
  revalidatePath(`/${guard.clientSlug}`, "layout");
  return { ok: true, notified };
}

// ---------------------------------------------------------------- withdraw

const WithdrawInput = z.object({ clientSlug: Slug, id: z.string().uuid() });

export type WithdrawResult = { ok: true } | Fail;

/**
 * The agency takes back a design the client hasn't decided on yet (wrong
 * file, a newer version coming). Decided designs stay: they are the record
 * of what the client agreed to.
 */
export async function withdrawCreative(input: z.input<typeof WithdrawInput>): Promise<WithdrawResult> {
  const parsed = WithdrawInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const guard = await requireAgencyClientAccess(parsed.data.clientSlug);
  if (!guard.ok) return guardError(guard);

  const db = admin();
  const { data, error } = await db
    .from("creative_approvals")
    .delete()
    .eq("id", parsed.data.id)
    .eq("client_id", guard.clientId)
    .eq("status", "pending")
    .select("storage_path");
  if (error) return { ok: false, error: isMissingTableError(error) ? NEEDS_MIGRATION : "Nie udało się wycofać projektu." };
  if (!data?.length) return { ok: false, error: "Klient już podjął decyzję - projekt zostaje w historii." };

  const paths = data.map((r) => String(r.storage_path)).filter(Boolean);
  if (paths.length) await db.storage.from(APPROVALS_BUCKET).remove(paths).catch(() => undefined);

  revalidatePath(`/${guard.clientSlug}`, "layout");
  return { ok: true };
}

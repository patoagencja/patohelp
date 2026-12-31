"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { announceBatch } from "@/lib/approvals/mail";
import { notifyAgencyOfBatchDecision, notifyAgencyOfDecision } from "@/lib/approvals/notify";
import {
  ALLOWED_MIME,
  APPROVALS_BUCKET,
  APPROVALS_MIGRATION,
  APPROVALS_VERSIONS_MIGRATION,
  MAX_BYTES,
  batchDecisionIds,
  buildStoragePath,
  canRevise,
  decide,
  formatBytes,
  isApprovalStatus,
  isMissingVersionColumns,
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
const NEEDS_VERSIONS = `Wersje wymagają aktualizacji bazy (migracja ${APPROVALS_VERSIONS_MIGRATION}).`;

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

type Revisable = { batchId: string; batchName: string | null; version: number };

/**
 * The design a corrected version replaces: this client's, sent back with
 * "Poprawki", and without a newer version yet.
 */
async function loadRevisable(db: SupabaseClient, clientId: string, parentId: string): Promise<{ ok: true; value: Revisable } | Fail> {
  const { data, error } = await db
    .from("creative_approvals")
    .select("id, batch_id, batch_name, status, version")
    .eq("id", parentId)
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) {
    if (isMissingVersionColumns(error)) return { ok: false, error: NEEDS_VERSIONS };
    return { ok: false, error: isMissingTableError(error) ? NEEDS_MIGRATION : "Nie udało się przygotować wysyłki." };
  }
  if (!data || !isApprovalStatus(data.status)) return { ok: false, error: "Nie znaleziono projektu." };
  const { data: newer, error: newerError } = await db
    .from("creative_approvals")
    .select("id")
    .eq("parent_id", parentId)
    .limit(1);
  if (newerError) return { ok: false, error: "Nie udało się przygotować wysyłki." };
  const version = Number(data.version) || 1;
  if (!canRevise({ status: data.status, version }, (newer ?? []).length > 0)) {
    return {
      ok: false,
      error: (newer ?? []).length
        ? "Poprawiona wersja tego projektu już czeka na klienta - odśwież stronę."
        : "Poprawioną wersję można wysłać tylko do projektu, przy którym klient poprosił o poprawki.",
    };
  }
  return { ok: true, value: { batchId: String(data.batch_id).toLowerCase(), batchName: (data.batch_name as string | null) ?? null, version } };
}

// ------------------------------------------------------------------ upload

const PrepareInput = z.object({
  clientSlug: Slug,
  batchId: z.string().uuid().optional().nullable(),
  /** A corrected version of this design (migration 0053). */
  parentId: z.string().uuid().optional().nullable(),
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

  // A corrected version lives in its parent's zestaw (and folder).
  let batchId = parsed.data.batchId?.toLowerCase() ?? randomUUID();
  if (parsed.data.parentId) {
    const parent = await loadRevisable(db, guard.clientId, parsed.data.parentId);
    if (!parent.ok) return parent;
    batchId = parent.value.batchId;
  }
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
  parentId: z.string().uuid().optional().nullable(),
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
  const { clientSlug, path, meta, parentId } = parsed.data;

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

  // A corrected version: checked again here (the client can't decide on a
  // design marked "Poprawki", but another tab may have sent a version), and
  // it keeps its parent's zestaw whatever the form sent.
  let version: { parent_id: string; version: number; batch_name: string | null } | null = null;
  if (parentId) {
    // A replayed finalize (a retry after a lost answer) finds its own row
    // first: the parent re-check below would now see that row as the newer
    // version and discard() the very file it points at.
    const already = await db
      .from("creative_approvals")
      .select("id")
      .eq("client_id", guard.clientId)
      .eq("storage_path", path)
      .maybeSingle();
    if (already.data?.id) return { ok: true, id: String(already.data.id) };
    const parent = await loadRevisable(db, guard.clientId, parentId);
    if (!parent.ok || parent.value.batchId !== parts.batchId) {
      await discard();
      return parent.ok ? { ok: false, error: "Nieprawidłowa ścieżka pliku." } : parent;
    }
    version = { parent_id: parentId, version: parent.value.version + 1, batch_name: parent.value.batchName };
  }

  const { data, error } = await db
    .from("creative_approvals")
    .insert({
      client_id: guard.clientId,
      batch_id: parts.batchId,
      batch_name: version ? version.batch_name : fields.value.batchName,
      title: fields.value.title,
      caption: fields.value.caption,
      placement: fields.value.placement,
      storage_path: path,
      mime_type: mime,
      size_bytes: size,
      created_by: guard.user.id,
      ...(version ? { parent_id: version.parent_id, version: version.version } : {}),
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") {
      // Sent twice (a retry after a lost answer): the first row stands.
      const existing = await db.from("creative_approvals").select("id").eq("storage_path", path).maybeSingle();
      if (existing.data?.id) return { ok: true, id: String(existing.data.id) };
      // Otherwise the one-newer-version index: another tab was faster.
      if (version) {
        await discard();
        return { ok: false, error: "Poprawiona wersja tego projektu już czeka na klienta - odśwież stronę." };
      }
    }
    console.error("[approvals] insert failed", error.message);
    await discard();
    if (version && isMissingVersionColumns(error)) return { ok: false, error: NEEDS_VERSIONS };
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
  // select("*"): the version column only exists after migration 0053.
  const { data: row, error } = await db
    .from("creative_approvals")
    .select("*")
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
    version: Number(row.version) || 1,
  });

  // The layout too: the nav badge counts what still waits.
  revalidatePath(`/${guard.clientSlug}`, "layout");
  return { ok: true, notified };
}

// ------------------------------------------------------------ whole zestaw

const DecideBatchInput = z.object({
  clientSlug: Slug,
  batchId: z.string().uuid(),
  ids: z.array(z.string()).max(500),
});

export type DecideBatchResult = { ok: true; approved: string[]; notified: boolean } | Fail;

/**
 * "Akceptuję cały zestaw", after the confirm step. Approves exactly the
 * designs the client confirmed, and of those only the ones still pending
 * in that zestaw - something added after the page loaded, or decided in
 * another tab meanwhile, is left as it is. One e-mail to the agency.
 */
export async function decideCreativeBatch(input: z.input<typeof DecideBatchInput>): Promise<DecideBatchResult> {
  const parsed = DecideBatchInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const ids = batchDecisionIds(parsed.data.ids);
  if (!ids.ok) return ids;

  const guard = await requireClientEditor(parsed.data.clientSlug);
  if (!guard.ok) return guardError(guard);
  if (guard.role !== "client") {
    return { ok: false, error: "Decyzję podejmuje klient - jako agencja widzisz status i uwagi." };
  }

  const db = admin();
  const { data: updated, error } = await db
    .from("creative_approvals")
    .update({
      status: "approved",
      comment: null,
      decided_by: guard.user.id,
      decided_at: new Date().toISOString(),
    })
    .eq("client_id", guard.clientId)
    .eq("batch_id", parsed.data.batchId.toLowerCase())
    .eq("status", "pending")
    .in("id", ids.value)
    .select("id, title, batch_name, created_at");
  if (error) {
    console.error("[approvals] batch decision failed", error.message);
    return { ok: false, error: isMissingTableError(error) ? NEEDS_MIGRATION : "Nie udało się zapisać decyzji. Spróbuj ponownie." };
  }
  const rows = (updated ?? []).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (!rows.length) return { ok: false, error: "Te projekty mają już decyzję - odśwież stronę." };

  const { data: client } = await db.from("clients").select("name").eq("id", guard.clientId).maybeSingle();
  const notified = await notifyAgencyOfBatchDecision(db, {
    clientId: guard.clientId,
    clientName: (client?.name as string | undefined) ?? guard.clientSlug,
    clientSlug: guard.clientSlug,
    batchName: (rows.find((r) => r.batch_name)?.batch_name as string | undefined) ?? null,
    titles: rows.map((r) => String(r.title)),
    decidedBy: isShareViewerEmail(guard.user.email) ? "Link z hasłem" : guard.user.email ?? null,
  });

  revalidatePath(`/${guard.clientSlug}`, "layout");
  return { ok: true, approved: rows.map((r) => String(r.id)), notified };
}

// ---------------------------------------------------------------- announce

const AnnounceInput = z.object({ clientSlug: Slug, batchId: z.string().uuid() });

export type AnnounceBatchResult = { ok: true; recipients: number } | Fail;

/**
 * Agency, right after a zestaw went up: "Masz 3 nowe projekty do
 * akceptacji" to the client's people (lib/approvals/mail.ts). Once per
 * zestaw; skipped silently without mail config or recipients.
 */
export async function announceCreativeBatch(input: z.input<typeof AnnounceInput>): Promise<AnnounceBatchResult> {
  const parsed = AnnounceInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const guard = await requireAgencyClientAccess(parsed.data.clientSlug);
  if (!guard.ok) return guardError(guard);
  const res = await announceBatch(admin(), { clientId: guard.clientId, batchId: parsed.data.batchId.toLowerCase() });
  return { ok: true, recipients: res.sent };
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

"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { loadClientQuestions, type MyQuestion } from "@/lib/ask-us/load";
import { notifyAgencyOfQuestion } from "@/lib/ask-us/notify";
import {
  ASK_MIGRATION,
  DAILY_LIMIT,
  LIMIT_REACHED,
  contextLine,
  deepLinkPath,
  findDuplicate,
  rateLimit,
  sanitizeContext,
  validateQuestion,
  warsawDayStart,
} from "@/lib/ask-us/rules";
import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { RANGE_LABELS } from "@/lib/dashboard/ranges";
import { requireClientEditor, type GuardFailure } from "@/lib/integrations/guard";
import { isMissingTableError } from "@/lib/shop/parse";
import { createAdminClient } from "@/lib/supabase/admin";

// "Zapytaj nas". The client's own users ask (password-link viewers
// included); agency users answer on /clients. Every write uses the service
// role after the guard - the table has no write policies (migration 0052).

type Fail = { ok: false; error: string };

const NEEDS_MIGRATION = `Funkcja wymaga aktualizacji bazy (migracja ${ASK_MIGRATION}).`;
const PRESETS = RANGE_LABELS as Readonly<Record<string, string>>;

function guardError(g: GuardFailure): Fail {
  if (g.status === 401) return { ok: false, error: "Sesja wygasła - zaloguj się ponownie." };
  if (g.status === 404) return { ok: false, error: "Nie znaleziono klienta." };
  return { ok: false, error: "Brak uprawnień do tej akcji." };
}

const admin = () => createAdminClient() as unknown as SupabaseClient;

const Slug = z.string().min(1).max(100);

const AskInput = z.object({
  clientSlug: Slug,
  question: z.string().max(5_000),
  // Cut down field by field in sanitizeContext; bounded here so a crafted
  // request can't post megabytes.
  context: z.record(z.unknown()).refine((v) => JSON.stringify(v).length <= 4_000),
});

export type AskResult = { ok: true; id: string; remaining: number; notified: boolean } | Fail;

/**
 * Store a client's question with the context of the card it came from and
 * e-mail the agency. At most DAILY_LIMIT per client per Warsaw day; the same
 * words from the same person within a couple of minutes count once.
 */
export async function askQuestion(input: z.input<typeof AskInput>): Promise<AskResult> {
  const parsed = AskInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane pytania." };

  const guard = await requireClientEditor(parsed.data.clientSlug);
  if (!guard.ok) return guardError(guard);
  if (guard.role !== "client") {
    return { ok: false, error: "Pytania zadaje klient - jako agencja widzisz je w „Pytania klientów”." };
  }

  const question = validateQuestion(parsed.data.question);
  if (!question.ok) return question;
  const context = sanitizeContext(parsed.data.context);
  if (!context) return { ok: false, error: "Nie udało się ustalić, czego dotyczy pytanie. Odśwież stronę." };

  const db = admin();
  const now = new Date();
  const { data: today, error: readError } = await db
    .from("client_questions")
    .select("id, asked_by, question, created_at")
    .eq("client_id", guard.clientId)
    .gte("created_at", warsawDayStart(now).toISOString())
    .order("created_at", { ascending: false })
    .limit(DAILY_LIMIT + 5);
  if (readError) {
    if (isMissingTableError(readError)) return { ok: false, error: NEEDS_MIGRATION };
    console.error("[ask-us] limit read failed", readError.message);
    return { ok: false, error: "Nie udało się wysłać pytania. Spróbuj ponownie." };
  }
  const recent = (today ?? []) as { id: string; asked_by: string | null; question: string; created_at: string }[];

  const again = findDuplicate(recent, guard.user.id, question.value, now);
  if (again) return { ok: true, id: again.id, remaining: rateLimit(recent.length).remaining, notified: false };

  const limit = rateLimit(recent.length);
  if (!limit.ok) return { ok: false, error: LIMIT_REACHED };

  const { data: row, error } = await db
    .from("client_questions")
    .insert({
      client_id: guard.clientId,
      asked_by: guard.user.id,
      context,
      question: question.value,
    })
    .select("id")
    .single();
  if (error || !row) {
    console.error("[ask-us] insert failed", error?.message);
    return { ok: false, error: isMissingTableError(error) ? NEEDS_MIGRATION : "Nie udało się wysłać pytania. Spróbuj ponownie." };
  }

  const { data: client } = await db.from("clients").select("name").eq("id", guard.clientId).maybeSingle();
  const notified = await notifyAgencyOfQuestion(db, {
    clientId: guard.clientId,
    clientName: (client?.name as string | undefined) ?? guard.clientSlug,
    question: question.value,
    askedBy: isShareViewerEmail(guard.user.email) ? "Link z hasłem" : guard.user.email ?? null,
    context: contextLine(context, PRESETS),
    path: deepLinkPath(guard.clientSlug, context),
  });

  return { ok: true, id: String(row.id), remaining: limit.remaining - 1, notified };
}

const ListInput = z.object({ clientSlug: Slug });

export type ListResult = { ok: true; items: MyQuestion[] } | Fail;

/** "Twoje pytania": the client's questions and whether we answered. */
export async function listMyQuestions(input: z.input<typeof ListInput>): Promise<ListResult> {
  const parsed = ListInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const guard = await requireClientEditor(parsed.data.clientSlug);
  if (!guard.ok) return guardError(guard);

  const data = await loadClientQuestions(guard.clientId);
  if (!data.available) return { ok: false, error: NEEDS_MIGRATION };
  if (data.failed) return { ok: false, error: "Nie udało się wczytać pytań. Spróbuj ponownie." };
  return { ok: true, items: data.items };
}

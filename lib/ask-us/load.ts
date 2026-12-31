import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  contextLine,
  deepLinkPath,
  isQuestionStatus,
  sanitizeContext,
  type AskContext,
  type QuestionStatus,
} from "@/lib/ask-us/rules";
import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { RANGE_LABELS } from "@/lib/dashboard/ranges";
import { isMissingTableError } from "@/lib/shop/parse";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// "Zapytaj nas" reads. Everything is read as the viewer (RLS: a client user
// sees their own client's questions, agency users every client's); only the
// askers' addresses for the agency's list come through the service role,
// for rows the viewer could already see.

const PRESETS = RANGE_LABELS as Readonly<Record<string, string>>;
const CLIENT_LIST_LIMIT = 20;
const INBOX_LIMIT = 80;

export interface AskUsState {
  /** False until migration 0052 has run: the affordance stays hidden. */
  available: boolean;
  /** How many questions this client has asked (the sheet's "Twoje pytania"). */
  count: number;
}

/**
 * Whether "Zapytaj nas" can show for this client and how many questions it
 * has asked. One small read through RLS; never throws - any failure keeps
 * the panel exactly as it was before this feature.
 */
export const getAskUsState = cache(async (clientId: string): Promise<AskUsState> => {
  try {
    // GET with limit(1), not a HEAD count: a HEAD answer has no body, so a
    // missing table would come back without its error code.
    const { count, error } = await createClient()
      .from("client_questions")
      .select("id", { count: "exact" })
      .eq("client_id", clientId)
      .limit(1);
    if (error) return { available: false, count: 0 };
    return { available: true, count: count ?? 0 };
  } catch {
    return { available: false, count: 0 };
  }
});

/** One question as the client's own list shows it. */
export interface MyQuestion {
  id: string;
  question: string;
  /** "Przegląd · Wydatki · Ostatnie 30 dni". */
  where: string;
  status: QuestionStatus;
  agencyNote: string | null;
  createdAt: string;
  answeredAt: string | null;
}

type Row = {
  id: string;
  client_id: string;
  asked_by: string | null;
  context: unknown;
  question: string;
  status: string;
  agency_note: string | null;
  created_at: string;
  answered_at: string | null;
};

const COLUMNS = "id, client_id, asked_by, context, question, status, agency_note, created_at, answered_at";

function whereOf(ctx: AskContext | null): string {
  return ctx ? contextLine(ctx, PRESETS) : "Panel";
}

export type MyQuestionsData = { available: false } | { available: true; items: MyQuestion[]; failed: boolean };

/** The client's questions, newest first (RLS keeps it to their own). */
export async function loadClientQuestions(clientId: string): Promise<MyQuestionsData> {
  const { data, error } = await createClient()
    .from("client_questions")
    .select(COLUMNS)
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(CLIENT_LIST_LIMIT);
  if (error) {
    if (isMissingTableError(error)) return { available: false };
    console.error("[ask-us] client list failed", error.message);
    return { available: true, items: [], failed: true };
  }
  const items = ((data ?? []) as Row[]).flatMap((r): MyQuestion[] =>
    isQuestionStatus(r.status)
      ? [
          {
            id: r.id,
            question: r.question,
            where: whereOf(sanitizeContext(r.context)),
            status: r.status,
            agencyNote: r.agency_note,
            createdAt: r.created_at,
            answeredAt: r.answered_at,
          },
        ]
      : []
  );
  return { available: true, items, failed: false };
}

/** One question in the agency's "Pytania klientów". */
export interface InboxQuestion extends MyQuestion {
  clientName: string;
  clientSlug: string;
  /** "/nordwood/reklamy?range=7d": the place it was asked from. */
  href: string;
  /** "ania@firma.pl", "Link z hasłem"; null = unknown or deleted user. */
  askedBy: string | null;
}

export type InboxData =
  | { available: false }
  | { available: true; items: InboxQuestion[]; open: number; failed: boolean };

/**
 * Every client's questions, newest first, for the agency's list. The caller
 * has checked the viewer is an agency user; the rows are still read through
 * RLS, which gives agency users every client.
 */
export async function loadAgencyInbox(clients: { id: string; slug: string; name: string }[]): Promise<InboxData> {
  const supabase = createClient();
  const [rows, open] = await Promise.all([
    supabase.from("client_questions").select(COLUMNS).order("created_at", { ascending: false }).limit(INBOX_LIMIT),
    supabase.from("client_questions").select("id", { count: "exact" }).eq("status", "open").limit(1),
  ]);
  if (rows.error) {
    if (isMissingTableError(rows.error)) return { available: false };
    console.error("[ask-us] inbox read failed", rows.error.message);
    return { available: true, items: [], open: 0, failed: true };
  }
  const list = (rows.data ?? []) as Row[];
  const byId = new Map(clients.map((c) => [c.id, c]));
  const askers = await askerLabels(list.map((r) => r.asked_by).filter((v): v is string => !!v));

  const items: InboxQuestion[] = [];
  for (const r of list) {
    const client = byId.get(r.client_id);
    if (!client || !isQuestionStatus(r.status)) continue;
    const ctx = sanitizeContext(r.context);
    items.push({
      id: r.id,
      question: r.question,
      where: whereOf(ctx),
      status: r.status,
      agencyNote: r.agency_note,
      createdAt: r.created_at,
      answeredAt: r.answered_at,
      clientName: client.name,
      clientSlug: client.slug,
      href: ctx ? deepLinkPath(client.slug, ctx) : `/${encodeURIComponent(client.slug)}`,
      askedBy: r.asked_by ? askers.get(r.asked_by) ?? null : null,
    });
  }
  return { available: true, items, open: open.count ?? items.filter((i) => i.status === "open").length, failed: false };
}

async function askerLabels(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  try {
    const admin = createAdminClient() as unknown as SupabaseClient;
    const { data } = await admin.from("users").select("id, email").in("id", unique);
    for (const u of (data ?? []) as { id: string; email: string | null }[]) {
      if (u.email) out.set(u.id, isShareViewerEmail(u.email) ? "Link z hasłem" : u.email);
    }
  } catch {
    // Labels are a nicety; the question itself still shows.
  }
  return out;
}

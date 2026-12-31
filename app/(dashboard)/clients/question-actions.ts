"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { ASK_MIGRATION, answerPatch, validateNote } from "@/lib/ask-us/rules";
import { requireAgencyUser } from "@/lib/integrations/guard";
import { isMissingTableError } from "@/lib/shop/parse";
import { createAdminClient } from "@/lib/supabase/admin";

// "Pytania klientów": the agency marks a client's question as answered
// ("Odpisaliśmy"), optionally with a short note the client sees in "Twoje
// pytania". Service role after the agency guard - the table has no write
// policies (migration 0052).

const Input = z.object({
  id: z.string().uuid(),
  answered: z.boolean(),
  note: z.string().max(5_000).optional().nullable(),
});

export type AnswerResult =
  | { ok: true; status: "open" | "answered"; answeredAt: string | null; note: string | null }
  | { ok: false; error: string };

export async function setQuestionAnswered(input: z.input<typeof Input>): Promise<AnswerResult> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };

  const guard = await requireAgencyUser();
  if (!guard.ok) {
    return { ok: false, error: guard.status === 401 ? "Sesja wygasła - zaloguj się ponownie." : "Brak uprawnień do tej akcji." };
  }

  const note = validateNote(parsed.data.note ?? null);
  if (!note.ok) return note;

  const patch = answerPatch(parsed.data.answered, note.value, new Date());
  const db = createAdminClient() as unknown as SupabaseClient;
  const columns = "id, status, answered_at, agency_note";
  const table = () => db.from("client_questions");
  let { data, error } = await (parsed.data.answered
    ? // The first "Odpisaliśmy" stamps the time; editing the note later keeps it.
      table().update(patch).eq("id", parsed.data.id).eq("status", "open").select(columns)
    : table().update(patch).eq("id", parsed.data.id).select(columns));
  if (!error && parsed.data.answered && !data?.length) {
    ({ data, error } = await table()
      .update({ agency_note: patch.agency_note })
      .eq("id", parsed.data.id)
      .select(columns));
  }
  if (error) {
    console.error("[ask-us] answer failed", error.message);
    return {
      ok: false,
      error: isMissingTableError(error)
        ? `Funkcja wymaga aktualizacji bazy (migracja ${ASK_MIGRATION}).`
        : "Nie udało się zapisać. Spróbuj ponownie.",
    };
  }
  const row = data?.[0] as { status: "open" | "answered"; answered_at: string | null; agency_note: string | null } | undefined;
  if (!row) return { ok: false, error: "Nie znaleziono pytania - odśwież stronę." };

  revalidatePath("/clients");
  return { ok: true, status: row.status, answeredAt: row.answered_at, note: row.agency_note };
}

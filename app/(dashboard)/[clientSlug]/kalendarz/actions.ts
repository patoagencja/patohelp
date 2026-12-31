"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";

import {
  CUSTOM_EVENTS_MIGRATION,
  CUSTOM_EVENTS_TABLE,
  validateCustomEvent,
  type Field,
} from "@/lib/calendar/custom";
import { requireAgencyClientAccess, type GuardFailure } from "@/lib/integrations/guard";
import { isMissingTableError } from "@/lib/shop/parse";
import { createAdminClient } from "@/lib/supabase/admin";

// A client's own events in the Kalendarz. Agency only: every write uses the
// service role after the agency guard - the table has no write policies
// (migration 0051), so a client can never add, change or remove one.

export type CustomEventResult = { ok: true } | { ok: false; error: string; field?: Field };

const NEEDS_MIGRATION = `Własne wydarzenia wymagają aktualizacji bazy (migracja ${CUSTOM_EVENTS_MIGRATION}).`;
const FAILED = "Nie udało się zapisać. Spróbuj ponownie.";

function guardError(g: GuardFailure): CustomEventResult {
  if (g.status === 401) return { ok: false, error: "Sesja wygasła - zaloguj się ponownie." };
  if (g.status === 404) return { ok: false, error: "Nie znaleziono klienta." };
  return { ok: false, error: "Brak uprawnień do tej akcji." };
}

const admin = () => createAdminClient() as unknown as SupabaseClient;
// Calendar dates are Warsaw dates, whatever the server's timezone.
const warsawToday = () => formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd");

// Shape only (generous caps against oversized payloads); the real rules
// and their Polish messages live in lib/calendar/custom.ts.
const Slug = z.string().min(1).max(100);
const Draft = z.object({
  name: z.string().max(1000),
  start: z.string().max(40),
  end: z.string().max(40).optional().nullable(),
  size: z.string().max(40),
  note: z.string().max(5000).optional().nullable(),
  url: z.string().max(2000).optional().nullable(),
});

const CreateInput = z.object({ clientSlug: Slug, event: Draft });
const UpdateInput = z.object({ clientSlug: Slug, id: z.string().uuid(), event: Draft });
const DeleteInput = z.object({ clientSlug: Slug, id: z.string().uuid() });

function dbError(error: { code?: string | null; message?: string } | null, what: string): CustomEventResult {
  if (isMissingTableError(error)) return { ok: false, error: NEEDS_MIGRATION };
  console.error(`[calendar] custom event ${what} failed`, error?.message);
  return { ok: false, error: FAILED };
}

function refresh(clientSlug: string) {
  revalidatePath(`/${clientSlug}/kalendarz`);
}

export async function createCustomEvent(input: z.input<typeof CreateInput>): Promise<CustomEventResult> {
  const parsed = CreateInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane wydarzenia." };
  const { clientSlug, event } = parsed.data;

  const guard = await requireAgencyClientAccess(clientSlug);
  if (!guard.ok) return guardError(guard);

  const checked = validateCustomEvent(event, warsawToday());
  if (!checked.ok) return checked;
  const v = checked.value;

  const { error } = await admin().from(CUSTOM_EVENTS_TABLE).insert({
    client_id: guard.clientId,
    name: v.name,
    start_date: v.start,
    end_date: v.end,
    size: v.size,
    note: v.note,
    url: v.url,
    created_by: guard.user.id,
  });
  if (error) return dbError(error, "insert");
  refresh(clientSlug);
  return { ok: true };
}

export async function updateCustomEvent(input: z.input<typeof UpdateInput>): Promise<CustomEventResult> {
  const parsed = UpdateInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane wydarzenia." };
  const { clientSlug, id, event } = parsed.data;

  const guard = await requireAgencyClientAccess(clientSlug);
  if (!guard.ok) return guardError(guard);

  const checked = validateCustomEvent(event, warsawToday());
  if (!checked.ok) return checked;
  const v = checked.value;

  // Scoped to the slug's client too: an id from another client's page can
  // never be rewritten from this one.
  const { data, error } = await admin()
    .from(CUSTOM_EVENTS_TABLE)
    .update({
      name: v.name,
      start_date: v.start,
      end_date: v.end,
      size: v.size,
      note: v.note,
      url: v.url,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("client_id", guard.clientId)
    .select("id");
  if (error) return dbError(error, "update");
  if (!data?.length) {
    refresh(clientSlug);
    return { ok: false, error: "Nie znaleziono wydarzenia - mogło zostać usunięte." };
  }
  refresh(clientSlug);
  return { ok: true };
}

export async function deleteCustomEvent(input: z.input<typeof DeleteInput>): Promise<CustomEventResult> {
  const parsed = DeleteInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane wydarzenia." };
  const { clientSlug, id } = parsed.data;

  const guard = await requireAgencyClientAccess(clientSlug);
  if (!guard.ok) return guardError(guard);

  const { error } = await admin()
    .from(CUSTOM_EVENTS_TABLE)
    .delete()
    .eq("id", id)
    .eq("client_id", guard.clientId);
  // Already gone counts as done: the page shows the same either way.
  if (error) return dbError(error, "delete");
  refresh(clientSlug);
  return { ok: true };
}

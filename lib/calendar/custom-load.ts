import type { SupabaseClient } from "@supabase/supabase-js";

import { CUSTOM_EVENTS_TABLE, rowToCustomEvent, type CustomEvent } from "@/lib/calendar/custom";
import { isMissingTableError } from "@/lib/shop/parse";
import { createClient } from "@/lib/supabase/server";

// More than any client will plan in a year; keeps one bad import from
// flooding the page.
const ROW_LIMIT = 200;

export type CustomEventsState =
  /** Migration 0051 has run; `events` may be empty. */
  | { state: "ok"; events: CustomEvent[] }
  /** The table doesn't exist yet: the calendar shows built-in occasions only. */
  | { state: "missing" }
  /** Any other read error: same as missing for the client, a note for the agency. */
  | { state: "failed" };

/**
 * The client's own events that haven't ended by `today` (Warsaw date), read
 * as the viewer: RLS lets a client user (password-link viewers included)
 * see only their own, agency users every client's. Never throws.
 *
 * `db`: a service-role client instead, for the Monday e-mail's cron (no
 * session there); only with a client id the caller resolved itself.
 */
export async function loadCustomEvents(clientId: string, today: string, db?: SupabaseClient): Promise<CustomEventsState> {
  try {
    const { data, error } = await (db ?? (createClient() as unknown as SupabaseClient))
      .from(CUSTOM_EVENTS_TABLE)
      .select("id, name, start_date, end_date, size, note, url")
      .eq("client_id", clientId)
      .gte("end_date", today)
      .order("start_date", { ascending: true })
      .limit(ROW_LIMIT);
    if (error) {
      if (isMissingTableError(error)) return { state: "missing" };
      console.error("[calendar] custom events read failed", error.message);
      return { state: "failed" };
    }
    const events: CustomEvent[] = [];
    for (const row of data ?? []) {
      const ev = rowToCustomEvent(row);
      if (ev) events.push(ev);
    }
    return { state: "ok", events };
  } catch (err) {
    console.error("[calendar] custom events read threw", err instanceof Error ? err.message : err);
    return { state: "failed" };
  }
}

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createAdminClient } from "@/lib/supabase/admin";

import { MARK_KEEP_DAYS, markExpired, parseMark, type ActionMark } from "./marks";

// Where "Zrobione / Pomiń" marks live: report_cache (migration 0013 -
// per-client jsonb, RLS on with no policy, so service role only), one row
// per action under "today-mark:<stable key>". The same store the sync
// bookkeeping and the tracking audit use, so no migration. One row per
// action rather than one per client: two people marking at once each
// upsert their own row, nothing is read-modified-written. Access is checked
// before every call (the page's RLS client read, the server actions'
// requireClientEditor); this module only takes an authorized client id.

const TABLE = "report_cache";
const PREFIX = "today-mark:";
/** More than a quarter of daily marks; a cap, not an expected size. */
const READ_LIMIT = 500;
const DAY_MS = 86_400_000;

const cutoff = (nowMs: number) => new Date(nowMs - MARK_KEEP_DAYS * DAY_MS).toISOString();

/** The client's live marks; null when the store can't be read (the page then hides the buttons). */
export async function readMarks(admin: SupabaseClient, clientId: string, nowMs = Date.now()): Promise<ActionMark[] | null> {
  try {
    const { data, error } = await admin
      .from(TABLE)
      .select("payload")
      .eq("client_id", clientId)
      .like("cache_key", `${PREFIX}%`)
      .gte("generated_at", cutoff(nowMs))
      .order("generated_at", { ascending: false })
      .limit(READ_LIMIT);
    if (error) {
      console.warn("[today-marks] read failed", error.message);
      return null;
    }
    const out: ActionMark[] = [];
    for (const row of data ?? []) {
      const m = parseMark((row as { payload: unknown }).payload);
      if (m && !markExpired(m, nowMs)) out.push(m);
    }
    return out;
  } catch (err) {
    console.warn("[today-marks] read failed", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Per request: the actions section and anything else on the page share one read. */
export const getTodayMarks = cache(async (clientId: string): Promise<ActionMark[] | null> => {
  try {
    return await readMarks(createAdminClient(), clientId);
  } catch {
    return null;
  }
});

export async function writeMark(admin: SupabaseClient, clientId: string, mark: ActionMark): Promise<boolean> {
  try {
    const { error } = await admin.from(TABLE).upsert(
      {
        client_id: clientId,
        cache_key: `${PREFIX}${mark.key}`,
        payload: mark as unknown as Record<string, unknown>,
        generated_at: mark.at,
      },
      { onConflict: "client_id,cache_key" }
    );
    if (error) console.warn("[today-marks] write failed", error.message);
    return !error;
  } catch (err) {
    console.warn("[today-marks] write failed", err instanceof Error ? err.message : err);
    return false;
  }
}

export async function deleteMark(admin: SupabaseClient, clientId: string, key: string): Promise<boolean> {
  try {
    const { error } = await admin
      .from(TABLE)
      .delete()
      .eq("client_id", clientId)
      .eq("cache_key", `${PREFIX}${key}`);
    if (error) console.warn("[today-marks] delete failed", error.message);
    return !error;
  } catch (err) {
    console.warn("[today-marks] delete failed", err instanceof Error ? err.message : err);
    return false;
  }
}

/** Drops the client's marks past the keep window. Best effort: a miss only leaves rows the read ignores. */
export async function pruneMarks(admin: SupabaseClient, clientId: string, nowMs = Date.now()): Promise<void> {
  try {
    await admin
      .from(TABLE)
      .delete()
      .eq("client_id", clientId)
      .like("cache_key", `${PREFIX}%`)
      .lt("generated_at", cutoff(nowMs));
  } catch {
    // Nothing to do: expired rows are filtered out on read.
  }
}

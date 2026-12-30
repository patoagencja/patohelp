import type { SupabaseClient } from "@supabase/supabase-js";

import { checkThrottle } from "@/lib/connections/attach";
import type { ConnectionProvider } from "@/lib/connections/ids";
import type { LossState } from "@/lib/connections/reminders";
import { readSyncState, readSyncStates, writeSyncState } from "@/lib/integrations/sync-state";

// Per-client connection bookkeeping in report_cache (migration 0013: RLS on,
// no policy, service role only) under "sync:" keys - no new migration, so
// the Połączenia page and the reminders work on today's schema. Every
// reader treats a failed read as "nothing known".

/** Accounts the agency identities stopped reading (written by the reminder cron). */
const LOSS_KEY = "access-loss";
/** Who last connected each platform from the Połączenia page. */
const LOG_KEY = "connections-log";
/** Recent "Sprawdź" / "Zapisz" times (shared API limits of the agency identities). */
const THROTTLE_KEY = "connections-throttle";

export interface ConnectionLogEntry {
  by: "agency" | "client";
  at: string;
  /** attach: accounts added; switch: moved onto the agency identity. */
  action: "attach" | "switch";
}

export type ConnectionLog = Partial<Record<ConnectionProvider, ConnectionLogEntry>>;

export async function readLossState(admin: SupabaseClient, clientId: string): Promise<LossState> {
  const res = await readSyncState<LossState>(admin, clientId, LOSS_KEY);
  return res.value ?? {};
}

export async function readLossStates(admin: SupabaseClient, clientIds: string[]): Promise<Map<string, LossState> | null> {
  return readSyncStates<LossState>(admin, clientIds, LOSS_KEY);
}

export async function writeLossState(admin: SupabaseClient, clientId: string, state: LossState): Promise<boolean> {
  return writeSyncState(admin, clientId, LOSS_KEY, state);
}

/** Drop recorded losses of assets the identity reads again (seen by "Sprawdź" or a save). */
export async function clearRecoveredLosses(
  admin: SupabaseClient,
  clientId: string,
  provider: ConnectionProvider,
  readableKeys: ReadonlySet<string>
): Promise<void> {
  const res = await readSyncState<LossState>(admin, clientId, LOSS_KEY);
  const losses = res.value?.[provider];
  if (!res.ok || !losses) return;
  const kept = Object.fromEntries(Object.entries(losses).filter(([k]) => !readableKeys.has(k)));
  if (Object.keys(kept).length === Object.keys(losses).length) return;
  await writeSyncState(admin, clientId, LOSS_KEY, { ...res.value, [provider]: kept });
}

export async function logConnection(
  admin: SupabaseClient,
  clientId: string,
  provider: ConnectionProvider,
  entry: ConnectionLogEntry
): Promise<void> {
  const res = await readSyncState<ConnectionLog>(admin, clientId, LOG_KEY);
  await writeSyncState(admin, clientId, LOG_KEY, { ...(res.value ?? {}), [provider]: entry });
}

export async function readConnectionLog(admin: SupabaseClient, clientId: string): Promise<ConnectionLog> {
  return (await readSyncState<ConnectionLog>(admin, clientId, LOG_KEY)).value ?? {};
}

export async function readConnectionLogs(admin: SupabaseClient, clientIds: string[]): Promise<Map<string, ConnectionLog>> {
  return (await readSyncStates<ConnectionLog>(admin, clientIds, LOG_KEY)) ?? new Map();
}

/**
 * One "Sprawdź" / "Zapisz" slot for the client. Every client shares the
 * agency identities' API limits, so a busy button must not cost the others
 * their syncs. A soft limit: an unreadable store lets the call through.
 */
export async function takeCheckSlot(
  admin: SupabaseClient,
  clientId: string,
  now = Date.now()
): Promise<{ allowed: boolean; retryAfterMs: number }> {
  const res = await readSyncState<{ stamps?: unknown }>(admin, clientId, THROTTLE_KEY);
  if (!res.ok) return { allowed: true, retryAfterMs: 0 };
  const verdict = checkThrottle(res.value?.stamps, now);
  if (verdict.allowed) await writeSyncState(admin, clientId, THROTTLE_KEY, { stamps: verdict.stamps });
  return { allowed: verdict.allowed, retryAfterMs: verdict.retryAfterMs };
}

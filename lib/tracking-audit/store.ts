import type { SupabaseClient } from "@supabase/supabase-js";

import { readSyncState } from "@/lib/integrations/sync-state";

import { readStoredAudit, type AuditResult } from "./assess";

// Where the last "Audyt mierzenia" result lives: one report_cache row per
// client under "sync:tracking-audit" (sync-state: RLS on, no policy, service
// role only - no migration). Kept apart from run.ts so the page that shows
// the stored result doesn't load the GA4 client or the page fetcher.

export const TRACKING_AUDIT_KEY = "tracking-audit";

/** The stored last result, or null (none yet, unreadable, older shape). */
export async function readLastAudit(admin: SupabaseClient, clientId: string): Promise<AuditResult | null> {
  const read = await readSyncState<unknown>(admin, clientId, TRACKING_AUDIT_KEY);
  return read.ok ? readStoredAudit(read.value) : null;
}

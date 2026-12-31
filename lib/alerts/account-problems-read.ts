import type { SupabaseClient } from "@supabase/supabase-js";

import { accountStatusKey, readSnapshot, type AccountStatusSnapshot } from "@/lib/integrations/account-status";
import { readClientSyncStates } from "@/lib/integrations/sync-state";

// The read behind the account-problem alerts (lib/alerts/account-problems.ts):
// the Meta and Google snapshots the syncs keep in report_cache, in one
// small query. Service role only (report_cache has RLS on and no policy),
// so a user-scoped client simply reads nothing - and so does a database
// where no sync has checked an account yet.

/** Both platforms' snapshots (missing ones left out); throws on a failed read. */
export async function readAccountStatus(db: SupabaseClient, clientId: string): Promise<AccountStatusSnapshot[]> {
  const meta = accountStatusKey("meta_ads");
  const google = accountStatusKey("google_ads");
  const read = await readClientSyncStates(db, clientId, [meta, google]);
  if (!read) throw new Error("account status unreadable");
  return [readSnapshot(read.get(meta), "meta_ads"), readSnapshot(read.get(google), "google_ads")].filter(
    (s): s is AccountStatusSnapshot => s !== null
  );
}

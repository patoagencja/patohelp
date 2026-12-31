import type { SupabaseClient } from "@supabase/supabase-js";

import {
  MERCHANT_CONFIG_KEY,
  MERCHANT_STATUS_KEY,
  readMerchantConfig,
  readMerchantSnapshot,
  type MerchantSnapshot,
} from "@/lib/integrations/merchant-status";
import { readClientSyncStates } from "@/lib/integrations/sync-state";

// The read behind the Merchant Center alert (lib/alerts/merchant-products.ts):
// the snapshot the Google Ads sync keeps in report_cache, with the saved id
// in the same small query - a snapshot of an id no longer saved (changed or
// cleared in Ustawienia) says nothing. Service role only (report_cache has
// RLS on and no policy), so a user-scoped client simply reads nothing.

/** The current snapshot, or null; throws on a failed read. */
export async function readMerchantStatus(db: SupabaseClient, clientId: string): Promise<MerchantSnapshot | null> {
  const read = await readClientSyncStates(db, clientId, [MERCHANT_CONFIG_KEY, MERCHANT_STATUS_KEY]);
  if (!read) throw new Error("merchant status unreadable");
  const config = readMerchantConfig(read.get(MERCHANT_CONFIG_KEY));
  const snap = readMerchantSnapshot(read.get(MERCHANT_STATUS_KEY));
  return config && snap && snap.merchantId === config.merchantId ? snap : null;
}

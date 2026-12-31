import type { DashboardData } from "@/lib/dashboard/metrics";
import { syncCached } from "@/lib/dashboard/sync-cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllByDateChunks } from "@/lib/supabase/fetch-all";

import { sumPlatformClaims, type MerInput, type PlatformClaims } from "./mer";

// The data behind the MER card on a shop's Przegląd (lib/ecom/mer.ts): the
// numbers the KPI tiles already loaded, and the purchases Meta and Google
// attribute to their own ads, read from what the ad syncs already store in
// ads_daily.raw_data (purchases / purchase_value, PLN major units; Google
// also purchase_source) - Supabase only, never the ad APIs.

/**
 * The card's input from the dashboard data the page already holds - the
 * same GA4 sales, orders and "Zwrot z reklam" the tiles show. Null for
 * engagement clients: they never see sales.
 */
export function merInputFrom(data: DashboardData, shop: boolean): MerInput | null {
  if (!shop) return null;
  return {
    shop: true,
    start: data.rangeStart,
    end: data.rangeEnd,
    revenue: data.ecommerce.revenueMinorUnits,
    orders: data.ecommerce.transactions,
    mer: data.ecommerce.roas,
    spend: data.kpis.spendMinorUnits.value,
    split: {
      meta: data.platformSplit.metaSpendMinorUnits,
      google: data.platformSplit.googleSpendMinorUnits,
      tiktok: data.platformSplit.tiktokSpendMinorUnits,
    },
    comparable: data.comparable !== false,
    claims: null,
  };
}

interface ClaimsDbRow {
  provider: string;
  spend_minor_units: number | string | null;
  purchases: unknown;
  purchase_value: unknown;
  purchase_source: unknown;
}

/**
 * Meta and Google purchase claims over [start, end] (inclusive dates), as
 * two small JSON-safe totals. Service-role read, cached per sync stamp
 * (lib/dashboard/sync-cache): call ONLY with a client id resolved through
 * RLS (getClientBySlug).
 */
export function loadPlatformClaims(clientId: string, start: string, end: string): Promise<PlatformClaims> {
  return syncCached("platform-claims", clientId, [start, end], async () => {
    const admin = createAdminClient();
    const rows = await fetchAllByDateChunks<ClaimsDbRow>(
      start,
      end,
      14,
      (chunkStart, chunkEnd) => (from, to) =>
        admin
          .from("ads_daily")
          .select(
            "provider, spend_minor_units, purchases:raw_data->purchases, purchase_value:raw_data->purchase_value, purchase_source:raw_data->>purchase_source"
          )
          .eq("client_id", clientId)
          .in("provider", ["meta_ads", "google_ads"])
          .gte("date", chunkStart)
          .lte("date", chunkEnd)
          .order("date", { ascending: true })
          .order("provider", { ascending: true })
          .order("campaign_id", { ascending: true })
          .range(from, to)
          .overrideTypes<ClaimsDbRow[], { merge: false }>(),
      // Streams in under the tiles: never ahead of the reads the page paints.
      { lane: "background" }
    );
    return sumPlatformClaims(
      rows.map((r) => ({
        provider: r.provider,
        spend: r.spend_minor_units,
        purchases: r.purchases,
        purchaseValue: r.purchase_value,
        purchaseSource: r.purchase_source,
      }))
    );
  });
}

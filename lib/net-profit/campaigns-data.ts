import { syncCached } from "@/lib/dashboard/sync-cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllByDateChunks } from "@/lib/supabase/fetch-all";

import { type CampaignClaim, inSpans, sumCampaignClaims } from "./breakdown";

// The data behind "Zysk netto na kampaniach" on Wynik: per campaign, its
// spend and the purchase value its platform reports, read from what the ad
// syncs already store in ads_daily.raw_data (the same keys the MER card
// reads, lib/ecom/mer-data) - Supabase only, never the ad APIs.

interface ClaimsDbRow {
  provider: string;
  campaign_id: string;
  campaign_name: string | null;
  date: string;
  spend_minor_units: number | string | null;
  purchases: unknown;
  purchase_value: unknown;
  purchase_source: unknown;
}

/**
 * Campaign totals over the compared days (`spans`: inclusive runs of days
 * with shop sales, lib/net-profit/breakdown daySpans). Service-role read,
 * cached per sync stamp: call ONLY with a client id resolved through RLS
 * (getClientBySlug).
 */
export function loadCampaignClaims(clientId: string, spans: Array<[string, string]>): Promise<CampaignClaim[]> {
  if (spans.length === 0) return Promise.resolve([]);
  const start = spans[0][0];
  const end = spans[spans.length - 1][1];
  return syncCached("net-profit-campaigns", clientId, [JSON.stringify(spans)], async () => {
    const admin = createAdminClient();
    const rows = await fetchAllByDateChunks<ClaimsDbRow>(
      start,
      end,
      14,
      (chunkStart, chunkEnd) => (from, to) =>
        admin
          .from("ads_daily")
          .select(
            "provider, campaign_id, campaign_name, date, spend_minor_units, purchases:raw_data->purchases, purchase_value:raw_data->purchase_value, purchase_source:raw_data->>purchase_source"
          )
          .eq("client_id", clientId)
          .in("provider", ["meta_ads", "google_ads", "tiktok_ads"])
          .gte("date", chunkStart)
          .lte("date", chunkEnd)
          .order("date", { ascending: true })
          .order("provider", { ascending: true })
          .order("campaign_id", { ascending: true })
          .range(from, to)
          .overrideTypes<ClaimsDbRow[], { merge: false }>(),
      // Streams in under the net profit card: never ahead of the page's own reads.
      { lane: "background" }
    );
    return sumCampaignClaims(
      rows.map((r) => ({
        provider: r.provider,
        campaignId: String(r.campaign_id),
        campaignName: r.campaign_name,
        date: String(r.date).slice(0, 10),
        spend: r.spend_minor_units,
        purchases: r.purchases,
        purchaseValue: r.purchase_value,
        purchaseSource: r.purchase_source,
      })),
      (date) => inSpans(date, spans)
    );
  });
}

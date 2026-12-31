import type { SupabaseClient } from "@supabase/supabase-js";

import { addDaysIso, burnoutWindowStart, type AdsetDay, type AdsetSeries } from "@/lib/alerts/burnout";
import { distinctAdsetName } from "@/lib/dashboard/goal-names";
import { fetchAll } from "@/lib/supabase/fetch-all";

// The read behind the burned-out creative alerts (lib/alerts/burnout.ts):
// the last 8 full days of every Meta ad set from ads_adset_daily (migration
// 0033, synced by refresh-adsets). Campaign rows can't carry this - one
// campaign mixes ad sets with different audiences - and ads_ad_daily is
// synced for shops only.

type Row = {
  adset_id: string;
  adset_name: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  date: string;
  spend_minor_units: number | string | null;
  impressions: number | string | null;
  clicks: number | string | null;
  reach: number | string | null;
};

const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Every Meta ad set with delivery in the window, its days keyed by date.
 * Throws on a failed read (missing table included); the caller treats that
 * as "nothing to say", never as a broken scan.
 */
export async function readBurnoutAdsets(
  db: SupabaseClient,
  clientId: string,
  today: string
): Promise<AdsetSeries[]> {
  const start = burnoutWindowStart(today);
  const end = addDaysIso(today, -1);
  const rows = await fetchAll<Row>(
    (from, to) =>
      db
        .from("ads_adset_daily")
        .select("adset_id, adset_name, campaign_id, campaign_name, date, spend_minor_units, impressions, clicks, reach")
        .eq("client_id", clientId)
        .eq("provider", "meta_ads")
        .gte("date", start)
        .lte("date", end)
        .order("date", { ascending: true })
        .order("adset_id", { ascending: true })
        .range(from, to),
    // The alert scan streams in after the page: never ahead of its reads.
    { lane: "background" }
  );

  const byId = new Map<string, { adset: string; campaignId: string | null; campaign: string; days: Record<string, AdsetDay> }>();
  for (const r of rows) {
    const cur = byId.get(r.adset_id) ?? { adset: r.adset_id, campaignId: null, campaign: "", days: {} };
    // Oldest first: the latest names win (ad sets and campaigns get renamed).
    cur.adset = r.adset_name || cur.adset;
    cur.campaignId = r.campaign_id ?? cur.campaignId;
    cur.campaign = r.campaign_name || cur.campaign;
    cur.days[r.date] = {
      spend: toNum(r.spend_minor_units),
      impressions: toNum(r.impressions),
      clicks: toNum(r.clicks),
      reach: r.reach === null || r.reach === undefined ? null : toNum(r.reach),
    };
    byId.set(r.adset_id, cur);
  }

  return [...byId.entries()].map(([adsetId, a]) => ({
    adsetId,
    // "CLIENT | BRAND | ... | Remarketing" under a campaign named
    // "CLIENT | BRAND | ...": the card names the part that tells it apart.
    adsetName: a.campaign ? distinctAdsetName(a.adset, a.campaign) : a.adset,
    campaignId: a.campaignId,
    campaignName: a.campaign || null,
    days: a.days,
  }));
}

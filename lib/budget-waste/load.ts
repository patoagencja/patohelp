import { formatInTimeZone } from "date-fns-tz";

import type { DashboardData } from "@/lib/dashboard/metrics";
import { syncCached } from "@/lib/dashboard/sync-cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllByDateChunks } from "@/lib/supabase/fetch-all";

import {
  adsetCandidates,
  adsetUnits,
  analyzeBudgetWaste,
  campaignUnits,
  type AdsetTotals,
  type WasteClientKind,
  type WasteResult,
} from "./analyze";

const WARSAW_TZ = "Europe/Warsaw";
// Ad set rows are synced for ~35 days (up to 120 with goals); a longer
// period can't be covered, so it isn't read at all.
const MAX_ADSET_RANGE_DAYS = 62;

const DAY_MS = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const shift = (iso: string, days: number) => new Date(toMs(iso) + days * DAY_MS).toISOString().slice(0, 10);
const n = (v: unknown) => Number(v ?? 0) || 0;

/**
 * Per ad set (Meta) / ad group (Google) totals over [start, end] for the
 * given campaigns, from ads_adset_daily (migration 0033). [] when the table
 * is missing or the read fails: ad sets are an extra, campaigns still show.
 * Service role: call only for a client the viewer was verified to see.
 */
async function readAdsetTotals(
  clientId: string,
  start: string,
  end: string,
  campaignIds: string[]
): Promise<AdsetTotals[]> {
  if (!campaignIds.length) return [];
  const admin = createAdminClient();
  try {
    const raw = await fetchAllByDateChunks<Record<string, unknown>>(
      start,
      end,
      7,
      (s, e) => (lo, hi) =>
        admin
          .from("ads_adset_daily")
          .select("date, provider, campaign_id, adset_id, adset_name, spend_minor_units, impressions, clicks, conversions")
          .eq("client_id", clientId)
          .in("campaign_id", campaignIds)
          .gte("date", s)
          .lte("date", e)
          .order("date", { ascending: true })
          .order("provider", { ascending: true })
          .order("adset_id", { ascending: true })
          .range(lo, hi),
      { lane: "background" }
    );
    const recentFrom = shift(end, -2);
    const byKey = new Map<string, AdsetTotals>();
    for (const r of raw) {
      const provider = String(r.provider);
      const adsetId = String(r.adset_id);
      const key = `${provider}:${adsetId}`;
      let t = byKey.get(key);
      if (!t) {
        t = {
          provider,
          campaignId: String(r.campaign_id ?? ""),
          adsetId,
          adsetName: (r.adset_name as string | null) ?? adsetId,
          spend: 0,
          impressions: 0,
          clicks: 0,
          conversions: 0,
          recentSpend: 0,
        };
        byKey.set(key, t);
      }
      // Rows come oldest first: the newest name wins (ad sets get renamed).
      if (r.adset_name) t.adsetName = String(r.adset_name);
      const spend = n(r.spend_minor_units);
      t.spend += spend;
      t.impressions += n(r.impressions);
      t.clicks += n(r.clicks);
      t.conversions += n(r.conversions);
      if (String(r.date) >= recentFrom) t.recentSpend += spend;
    }
    return Array.from(byKey.values());
  } catch (err) {
    console.error("[budget-waste] ads_adset_daily read failed", (err as Error).message);
    return [];
  }
}

/**
 * "Gdzie przepalamy budżet" for the Reklamy page: the campaigns the page
 * already loaded (same period, same numbers) plus, where ad set rows cover
 * the period, the ad sets of the campaigns big enough to matter. No ad
 * platform call - Supabase only, shared until the next sync.
 */
export async function getBudgetWaste(
  clientId: string,
  kind: WasteClientKind,
  data: Pick<DashboardData, "campaigns" | "rangeStart" | "rangeEnd">
): Promise<WasteResult> {
  const today = formatInTimeZone(new Date(), WARSAW_TZ, "yyyy-MM-dd");
  const totalSpend = data.campaigns.reduce((s, c) => s + c.spendMinorUnits, 0);
  const rangeDays = Math.round((toMs(data.rangeEnd) - toMs(data.rangeStart)) / DAY_MS) + 1;
  const campaigns = campaignUnits(data.campaigns, { endIsToday: data.rangeEnd >= today, periodDays: rangeDays });

  const candidates = rangeDays <= MAX_ADSET_RANGE_DAYS ? adsetCandidates(data.campaigns, totalSpend) : [];
  const ids = Array.from(new Set(candidates.map((c) => c.campaignId))).sort();
  const adsetRows = ids.length
    ? await syncCached("budget-waste-adsets", clientId, [data.rangeStart, data.rangeEnd, ids.join(",")], () =>
        readAdsetTotals(clientId, data.rangeStart, data.rangeEnd, ids)
      )
    : [];

  return analyzeBudgetWaste({
    kind,
    totalSpend,
    campaigns,
    adsets: adsetUnits(adsetRows, candidates),
    current: data.rangeEnd >= shift(today, -1),
  });
}

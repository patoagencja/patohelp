import type { SupabaseClient } from "@supabase/supabase-js";

import { FLOW_GUARDS, type FlowState } from "@/lib/alerts/data-flow";
import { warsawOffsetMin } from "@/lib/alerts/data-flow-read";
import { isSiteDownNow } from "@/lib/alerts/site-guard";
import { readSiteStatus } from "@/lib/alerts/site-guard-read";
import type { DayTotals } from "@/lib/alerts/streaks";
import {
  addDaysIso,
  detectDrop,
  diagnoseDrop,
  type CampaignSeries,
  type DiagDay,
  type DiagnoseInput,
  type DropDiagnosis,
  type Outage,
  type OutageKind,
} from "@/lib/diagnose/drop";
import { channelOf } from "@/lib/ecom/channel";

// The reads behind "Dlaczego spadło?" (the maths is lib/diagnose/drop.ts,
// pure). Called from the alert scan (lib/alerts/anomalies.ts) with what it
// already holds - five weeks of ad rows per campaign, the account totals per
// day, the data-flow guards' state - so most days it adds nothing at all:
// the few small reads below run only once a drop is found. Never an external
// API: Supabase only, inside the scan that is cached per sync.

const DAY_MS = 86_400_000;
/** A guard that checked within this long counts as watching. */
const WATCHING_MS = DAY_MS;
/** Ad providers seen this recently must have synced since midnight. */
const PROVIDER_RECENT_DAYS = 7;
const PAID_CHANNELS = new Set(["meta", "google_ads", "tiktok"]);

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** The account totals the streaks use, plus Meta's reach for the frequency. */
function diagDays(
  days: Readonly<Record<string, DayTotals>>,
  rows: ReadonlyArray<Record<string, unknown>>
): Record<string, DiagDay> {
  const out: Record<string, DiagDay> = {};
  for (const [date, d] of Object.entries(days)) {
    out[date] = {
      spend: d.spend,
      impressions: d.impressions,
      clicks: d.clicks,
      sessions: d.sessions,
      orders: d.orders,
      sales: d.sales,
    };
  }
  for (const r of rows) {
    const reach = num(r.reach);
    const impressions = num(r.impressions);
    if (r.provider !== "meta_ads" || reach === null || reach <= 0 || impressions === null) continue;
    const day = (out[r.date as string] ??= {});
    day.freqImpressions = (day.freqImpressions ?? 0) + impressions;
    day.reach = (day.reach ?? 0) + reach;
  }
  return out;
}

/** Spend per campaign per day, for "Kampania ... nic nie wydała". */
function campaignSeries(rows: ReadonlyArray<Record<string, unknown>>): Record<string, CampaignSeries> {
  const out: Record<string, { name: string; spend: Record<string, number> }> = {};
  for (const r of rows) {
    const id = `${String(r.provider ?? "")}:${String(r.campaign_id)}`;
    const c = (out[id] ??= { name: (r.campaign_name as string | null) || String(r.campaign_id), spend: {} });
    const date = r.date as string;
    c.spend[date] = (c.spend[date] ?? 0) + (num(r.spend_minor_units) ?? 0);
  }
  return out;
}

/** Share of GA4 sessions from paid ads in the newest 30-day source snapshot. */
async function readPaidShare(db: SupabaseClient, clientId: string, today: string): Promise<number | null> {
  const { data, error } = await db
    .from("ga4_daily")
    .select("date, source_medium, sessions")
    .eq("client_id", clientId)
    .not("source_medium", "is", null)
    .gte("date", addDaysIso(today, -7))
    .lte("date", today)
    .order("date", { ascending: false })
    .limit(400);
  if (error || !data?.length) return null;
  const rows = data as Array<{ date: string; source_medium: string; sessions: unknown }>;
  const latest = rows[0].date;
  let paid = 0;
  let total = 0;
  for (const r of rows) {
    if (r.date !== latest) continue;
    const s = num(r.sessions) ?? 0;
    total += s;
    if (PAID_CHANNELS.has(channelOf(r.source_medium))) paid += s;
  }
  return total >= 100 ? paid / total : null;
}

/** Providers with a successful sync that started after midnight (Warsaw). */
async function readFreshProviders(
  db: SupabaseClient,
  clientId: string,
  providers: readonly string[],
  sinceIso: string
): Promise<Set<string> | null> {
  if (providers.length === 0) return new Set();
  const { data, error } = await db
    .from("sync_runs")
    .select("provider")
    .eq("client_id", clientId)
    .eq("status", "success")
    .in("provider", providers as string[])
    .gte("started_at", sinceIso)
    .limit(500);
  if (error) return null;
  return new Set((data ?? []).map((r) => (r as { provider: string }).provider));
}

/** The shop's last push of its sales (null: no key, or not readable). */
async function readLastShopPush(db: SupabaseClient, clientId: string): Promise<number | null> {
  const { data, error } = await db
    .from("shop_ingest_keys")
    .select("last_used_at")
    .eq("client_id", clientId)
    .order("last_used_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const t = Date.parse(String((data as { last_used_at: string | null }).last_used_at ?? ""));
  return Number.isFinite(t) ? t : null;
}

/** The data-flow incidents the guards still remember (open and the last closed one). */
function flowOutages(state: FlowState | null): Outage[] {
  const out: Outage[] = [];
  for (const g of FLOW_GUARDS) {
    if (g === "meta-pixel") continue; // Meta's own count is not a key result
    const t = state?.guards?.[g];
    const kind = g as OutageKind;
    if (t?.open?.since && t.open.lastSeen) {
      out.push({ kind, start: Date.parse(t.open.since), end: Date.parse(t.open.lastSeen) });
    }
    if (t?.closed?.since && t.closed.at) {
      out.push({ kind, start: Date.parse(t.closed.since), end: Date.parse(t.closed.at) });
    }
  }
  return out.filter((o) => Number.isFinite(o.start) && Number.isFinite(o.end) && o.end > o.start);
}

/**
 * The client's "Dlaczego spadło?" card, or null when nothing dropped. Never
 * throws for a failed side read - that piece of evidence is just missing.
 * Reads with the scan's (service-role) client.
 */
export async function loadDropDiagnosis(args: {
  db: SupabaseClient;
  clientId: string;
  /** Warsaw "yyyy-MM-dd". */
  today: string;
  shop: boolean;
  /** The scan's account totals per day (streakDays, shop sales merged in). */
  days: Readonly<Record<string, DayTotals>>;
  /** The scan's ads_daily rows (campaign_id, campaign_name, provider, date, spend, impressions, reach). */
  rows: ReadonlyArray<Record<string, unknown>>;
  flowState: FlowState | null;
  salesSource: "shop" | "ga4" | null;
  now?: Date;
}): Promise<DropDiagnosis | null> {
  const { db, clientId, today, shop } = args;
  const now = args.now ?? new Date();
  const days = diagDays(args.days, args.rows);
  const finding = detectDrop({ today, shop, days });
  if (!finding) return null;

  const offset = warsawOffsetMin(now);
  const midnight = Date.parse(`${today}T00:00:00Z`) - offset * 60_000;
  const recentFrom = addDaysIso(today, -PROVIDER_RECENT_DAYS);
  const adProviders = [
    ...new Set(
      args.rows
        .filter((r) => (r.date as string) >= recentFrom && typeof r.provider === "string")
        .map((r) => r.provider as string)
    ),
  ];
  const usesSessions = finding.key !== "clicks" && finding.dates.some((d) => typeof days[d]?.sessions === "number");
  const usesGa4 = usesSessions || (shop && args.salesSource === "ga4");
  const providers = [...adProviders, ...(usesGa4 ? ["ga4"] : [])];
  const salesFromShop = shop && args.salesSource === "shop" && (finding.key === "sales" || finding.key === "orders");

  const [site, paidShare, fresh, lastPush] = await Promise.all([
    readSiteStatus(db, clientId).catch(() => ({ available: false, status: null })),
    usesSessions ? readPaidShare(db, clientId, today).catch(() => null) : Promise.resolve(null),
    readFreshProviders(db, clientId, providers, new Date(midnight).toISOString()).catch(() => null),
    salesFromShop ? readLastShopPush(db, clientId).catch(() => null) : Promise.resolve(null),
  ]);

  const outages = flowOutages(args.flowState);
  const status = site.status;
  if (status) {
    if (status.state === "down") {
      // Still down - or down when the guard last looked (a stuck guard).
      const start = status.downSince ?? status.since;
      const ongoing = isSiteDownNow(status, now.getTime());
      const end = Math.max(start, ongoing ? now.getTime() : status.lastCheckedAt ?? start);
      outages.push({ kind: "site", start, end, ongoing });
    } else if (status.downSince !== null && status.since > status.downSince) {
      outages.push({ kind: "site", start: status.downSince, end: status.since });
    }
  }

  // A failed freshness read says nothing: better no "incomplete" than a false one.
  const incomplete: NonNullable<DiagnoseInput["incomplete"]> = {};
  if (fresh) {
    incomplete.ads = adProviders.some((p) => !fresh.has(p));
    incomplete.ga4 = usesGa4 && !fresh.has("ga4");
  }
  if (salesFromShop && lastPush !== null) incomplete.shop = lastPush < midnight;

  const checkedAt = args.flowState?.checkedAt ? Date.parse(args.flowState.checkedAt) : NaN;
  return diagnoseDrop({
    today,
    shop,
    days,
    campaigns: campaignSeries(args.rows),
    outages,
    utcOffsetMin: offset,
    paidShare,
    salesSource: args.salesSource,
    incomplete,
    watched: {
      site: status !== null && status.lastCheckedAt !== null && now.getTime() - status.lastCheckedAt <= WATCHING_MS,
      flow: Number.isFinite(checkedAt) && now.getTime() - checkedAt <= WATCHING_MS,
    },
  });
}

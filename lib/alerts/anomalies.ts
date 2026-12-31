import { subDays } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  accountProblemAlerts,
  campaignSpendFromRows,
  type AccountProblemAlert,
} from "@/lib/alerts/account-problems";
import { readAccountStatus } from "@/lib/alerts/account-problems-read";
import { merchantProductAlert, type MerchantProductAlert } from "@/lib/alerts/merchant-products";
import { readMerchantStatus } from "@/lib/alerts/merchant-read";
import { ALERT_ADS_COLUMNS, rowsWithin, type AlertAdsWindow } from "@/lib/alerts/ads-window";
import { buildBurnoutAlert, findBurnouts, type AdsetSeries, type BurnoutAlert } from "@/lib/alerts/burnout";
import { readBurnoutAdsets } from "@/lib/alerts/burnout-read";
import {
  buildCostAlert,
  findCostSpikes,
  supersededByCost,
  type CampaignSeries,
  type CostAlert,
  type CostDay,
} from "@/lib/alerts/cost-spikes";
import { currentFlowAlerts, readFlowState } from "@/lib/alerts/data-flow-read";
import { detectEcomAnomalies } from "@/lib/alerts/ecom";
import { readStreakSources } from "@/lib/alerts/streak-sources";
import {
  buildStreakAlert,
  mergeStreak,
  streakWindowStart,
  type DayTotals,
  type StreakMetric,
} from "@/lib/alerts/streaks";
import type { DropDiagnosis } from "@/lib/diagnose/drop";
import { loadDropDiagnosis } from "@/lib/diagnose/load";
import { fetchAll, fetchAllByDateChunks } from "@/lib/supabase/fetch-all";
import { createClient } from "@/lib/supabase/server";
import { formatMoneyPLN, formatPercent } from "@/lib/utils";

const WARSAW_TZ = "Europe/Warsaw";

export type AnomalySeverity = "critical" | "high" | "medium";

export interface Anomaly {
  id: string;
  severity: AnomalySeverity;
  scope: "client" | "campaign";
  scopeLabel: string;
  metric: string;
  direction: "up" | "down";
  changePct: number; // signed, e.g. +42.3
  title: string;
  description: string;
  /**
   * The card's "Dlaczego to ważne" / "Co z tym robimy", when the detector
   * knows better than the card's per-metric copy (streak alerts: the hint
   * comes from the other metrics on the same days).
   */
  why?: string;
  action?: string;
  /**
   * Multi-day runs: the streak alerts (lib/alerts/streaks.ts), burned-out
   * creatives (burnout.ts) and cost spikes (cost-spikes.ts). The id keeps
   * the run's first day, notify-alerts sends one e-mail per run, and the
   * card leads with the detector's own title and shows "N dni z rzędu".
   */
  streak?: { start: string; end: string; days: number };
  /**
   * Same-day data-flow guards (lib/alerts/data-flow.ts): the incident's
   * start and how the card names it ("od ok. 13:55"). The id stays the same
   * for the whole incident, so notify-alerts e-mails it once.
   */
  intraday?: { since: string; label: string };
  /**
   * A standing problem (lib/alerts/account-problems.ts: a blocked account,
   * rejected ads, a budget-limited campaign): the first day it was seen and
   * how the card names it ("od 28.12"). The id stays the same while it
   * lasts, and notify-alerts e-mails it once, not once a day.
   */
  ongoing?: { since: string; label: string };
  /**
   * Ids, status codes and policy reasons for the agency (Alerty shows it to
   * agency viewers only; the alert e-mails carry it). Client copy stays in
   * title / description / why / action.
   */
  agencyNote?: string;
  /**
   * The things the alert is about, named (Merchant Center: the products with
   * the most ad cost or sales). The card lists them under the description,
   * so the sentence above stays short; e-mails add them to the detail line.
   */
  list?: AlertList;
}

export interface AlertList {
  /** Over the rows: "Najwięcej kosztowały". */
  caption: string;
  rows: Array<{ name: string; note: string | null; value: string | null }>;
  /** Named things beyond the rows. */
  more: number;
}

/** An account problem (blocked account, rejected ads, budget limit) as the cards and e-mails show it. */
export function accountProblemAnomaly(p: AccountProblemAlert): Anomaly {
  return {
    id: p.id,
    severity: p.severity,
    scope: p.scope,
    scopeLabel: p.scopeLabel,
    metric: p.label,
    direction: "down",
    changePct: p.changePct,
    title: p.title,
    description: p.description,
    why: p.why,
    action: p.action,
    agencyNote: p.agencyNote,
    ongoing: { since: p.since, label: p.sinceLabel },
  };
}

/** Products the ads (or sales) point at that Merchant Center says are out of stock or disapproved. */
export function merchantProductAnomaly(p: MerchantProductAlert): Anomaly {
  return {
    id: p.id,
    severity: p.severity,
    scope: p.scope,
    scopeLabel: p.scopeLabel,
    metric: p.label,
    direction: "down",
    changePct: p.changePct,
    title: p.title,
    description: p.description,
    why: p.why,
    action: p.action,
    agencyNote: p.agencyNote,
    list: p.list,
    ongoing: { since: p.since, label: p.sinceLabel },
  };
}

/** "Najwięcej kosztowały: Sofa Lina (brak na stanie, ok. 120 zł), Fotel Ola (ok. 80 zł) i 2 inne." */
export function alertListText(list: AlertList | undefined): string | null {
  if (!list?.rows.length) return null;
  const rows = list.rows.map((r) => {
    const extra = [r.note, r.value].filter(Boolean).join(", ");
    return extra ? `${r.name} (${extra})` : r.name;
  });
  const n = list.more;
  const few = n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14);
  const more = n > 0 ? ` i ${n} ${n === 1 ? "inny" : few ? "inne" : "innych"}` : "";
  return `${list.caption}: ${rows.join("; ")}${more}.`;
}

/** What an e-mail / Telegram line says under the title: the numbers, what they are about, the hint. */
export function alertDetail(a: Anomaly): string {
  return [a.description, alertListText(a.list), a.action].filter(Boolean).join(" ");
}

// Recent window (3 full days) vs a 14-day baseline before it. Today is excluded
// because it's a partial day and would skew short-window averages.
const RECENT_DAYS = 3;
const BASE_DAYS = 14;

// Minimum baseline spend (grosze) for a campaign to be worth flagging — avoids
// noise from tiny/paused campaigns. 50 PLN.
const MIN_CAMPAIGN_SPEND = 5000;

const fmtDate = (d: Date) => formatInTimeZone(d, WARSAW_TZ, "yyyy-MM-dd");

interface Agg {
  spend: number;
  clicks: number;
  impressions: number;
}
const empty = (): Agg => ({ spend: 0, clicks: 0, impressions: 0 });
const cpc = (a: Agg) => (a.clicks > 0 ? a.spend / a.clicks : null);
const ctr = (a: Agg) => (a.impressions > 0 ? (a.clicks / a.impressions) * 100 : null);
const perDay = (v: number, days: number) => v / days;
const change = (recent: number, base: number) =>
  base > 0 ? (recent - base) / base : null;

const sev = (absPct: number): AnomalySeverity => (absPct >= 0.6 ? "high" : "medium");

const SEVERITY_RANK: Record<AnomalySeverity, number> = { critical: 0, high: 1, medium: 2 };

/**
 * A campaign carrying this share of the account's spend on a cost spike's
 * days IS the account: when the account's CPC streak card is up, a second
 * card about that campaign would say the same thing twice.
 */
const ACCOUNT_SHARE = 0.8;

/** The tag the Alerty card lifts out of the scope label ("... · Meta"). */
const PLATFORM_TAG: Record<string, string> = {
  meta_ads: "Meta",
  google_ads: "Google",
  tiktok_ads: "TikTok",
};

/** Campaign series for the cost spikes from the ads_daily rows the scan read (oldest first). */
function campaignSeries(rows: Array<Record<string, unknown>>): CampaignSeries[] {
  const byId = new Map<string, { name: string; provider: string | null; days: Record<string, CostDay> }>();
  for (const r of rows) {
    const id = r.campaign_id as string;
    const c = byId.get(id) ?? { name: id, provider: null, days: {} };
    // Oldest first: the latest name wins (campaigns get renamed).
    c.name = (r.campaign_name as string) || c.name;
    c.provider = (r.provider as string | undefined) ?? c.provider;
    const d = (c.days[r.date as string] ??= { spend: 0, clicks: 0, impressions: 0 });
    d.spend += Number(r.spend_minor_units) || 0;
    d.clicks += Number(r.clicks) || 0;
    d.impressions += Number(r.impressions) || 0;
    byId.set(id, c);
  }
  return [...byId.entries()].map(([campaignId, c]) => ({ campaignId, ...c }));
}

/** A campaign's cost spike as the cards and e-mails show it. */
export function costSpikeAnomaly(c: CostAlert): Anomaly {
  const tag = c.provider ? PLATFORM_TAG[c.provider] : undefined;
  return {
    id: c.id,
    severity: c.severity,
    scope: "campaign",
    scopeLabel: tag ? `${c.name} · ${tag}` : c.name,
    metric: c.label,
    direction: "up",
    changePct: c.changePct,
    title: c.title,
    description: c.description,
    why: c.why,
    action: c.action,
    streak: { start: c.start, end: c.end, days: c.days },
  };
}

/** A burned-out ad set as the cards and e-mails show it (Meta only). */
export function burnoutAnomaly(c: BurnoutAlert): Anomaly {
  return {
    id: c.id,
    severity: c.severity,
    scope: "campaign",
    scopeLabel: `${c.campaignName ?? "Zestaw reklam"} · Meta`,
    metric: "Kreacja",
    direction: "down",
    changePct: c.changePct,
    title: c.title,
    description: c.description,
    why: c.why,
    action: c.action,
    streak: { start: c.start, end: c.end, days: c.days },
  };
}

/**
 * Drop the older alerts a run card stands in for and hand back the card's
 * severity, raised to the most urgent alert it replaced (as mergeStreak).
 */
function standIn(alerts: Anomaly[], replaces: string | null, severity: AnomalySeverity): AnomalySeverity {
  if (!replaces) return severity;
  const i = alerts.findIndex((a) => a.id === replaces);
  if (i < 0) return severity;
  const [old] = alerts.splice(i, 1);
  return SEVERITY_RANK[old.severity] < SEVERITY_RANK[severity] ? old.severity : severity;
}

/**
 * Change-based anomaly detection: compares the last 3 days against the prior
 * 14-day baseline (account-wide and per campaign) and flags sudden spikes /
 * drops in CPC, CTR, clicks, spend and GA4 sessions. Next to them: streaks
 * of days against the same weekday of the last 4 weeks (lib/alerts/streaks.ts),
 * which replace the 3-day alert of the same metric; per campaign, cost
 * spikes against the same weekday (lib/alerts/cost-spikes.ts), and per Meta
 * ad set, burned-out creatives (lib/alerts/burnout.ts); ad account
 * problems the syncs found (lib/alerts/account-problems.ts); for shops,
 * advertised products Merchant Center says are out of stock or disapproved
 * (lib/alerts/merchant-products.ts). Computed live
 * from ads_daily / ga4_daily / ads_adset_daily (+ the shop's sales for
 * shops) and the syncs' small report_cache snapshots — no extra table
 * needed. The ads rows come from `shared` (readAlertAdsWindow) when the
 * caller runs both detectors.
 * `options.burnout: false` skips the ad set read (the agency client picker
 * counts only Pilne alerts, which a burned-out creative never is).
 */
export async function detectAnomalies(
  clientId: string,
  client?: SupabaseClient,
  shared?: AlertAdsWindow | Promise<AlertAdsWindow>,
  options: { burnout?: boolean } = {}
): Promise<Anomaly[]> {
  return (await scanAnomalies(clientId, client, shared, { diagnose: false, burnout: options.burnout })).anomalies;
}

/**
 * detectAnomalies plus "Dlaczego spadło?" (lib/diagnose): when the key
 * result dropped, the causes checked on the same rows the scan already
 * holds. The diagnosis never fails the scan - a broken one is just null.
 * `diagnose: false` skips it (the agency's client list, the e-mail cron:
 * a drop costs a few extra reads there for nobody to read); `burnout: false`
 * skips the ad set read (see detectAnomalies).
 */
export async function scanAnomalies(
  clientId: string,
  client?: SupabaseClient,
  shared?: AlertAdsWindow | Promise<AlertAdsWindow>,
  options: { diagnose?: boolean; burnout?: boolean } = {}
): Promise<{ anomalies: Anomaly[]; diagnosis: DropDiagnosis | null }> {
  // Accepts an admin client so the notify cron can read past RLS (no session).
  const supabase = client ?? createClient();
  const todayStr = fmtDate(new Date());
  const today = new Date(`${todayStr}T00:00:00`);

  // The checks look at today-17 .. yesterday (scanChangeAnomalies); the
  // streaks read 5 weeks: the scanned week + four of the same weekdays.
  const recentEnd = fmtDate(subDays(today, 1)); // yesterday
  const readStart = streakWindowStart(todayStr); // today-35

  // Sales-side checks (broken checkout etc.). Separate query so a missing
  // revenue column can never take down the ad/traffic checks below. Started
  // now rather than after them: it needs nothing from the ads read, and
  // awaiting it afterwards made every anomaly scan two round trips deep.
  const ecomPromise = detectEcomAnomalies(clientId, supabase).catch(
    // best effort
    () => [] as Anomaly[]
  );
  // Client type, season and (shops) sales for the streaks: same reasoning.
  const streakSourcesPromise = readStreakSources(supabase, clientId, todayStr).catch((err) => {
    console.warn(`[alerts/anomalies] streak sources for ${clientId} failed`, (err as Error)?.message);
    return null;
  });
  // Today's data-flow incidents (GA4 tag, cart, Meta pixel, shop feed):
  // checked by refresh-ga4, one small read here.
  const flowStatePromise = readFlowState(supabase, clientId).catch(() => null);
  // Ad account statuses the Meta and Google syncs keep (report_cache, no
  // migration): one small read; a failed one costs only those cards.
  const accountStatusPromise = readAccountStatus(supabase, clientId).catch((err) => {
    console.warn(`[alerts/anomalies] account status for ${clientId} unreadable`, (err as Error)?.message);
    return [];
  });
  // Merchant Center product statuses the Google Ads sync keeps for shops
  // (report_cache, no migration): one small read; a failed one costs only that card.
  const merchantPromise = readMerchantStatus(supabase, clientId).catch((err) => {
    console.warn(`[alerts/anomalies] merchant status for ${clientId} unreadable`, (err as Error)?.message);
    return null;
  });
  // Meta ad sets of the last 8 days for the burned-out creatives. A failed
  // read (no table before migration 0033) costs only those cards.
  const burnoutPromise: Promise<AdsetSeries[]> =
    options.burnout === false
      ? Promise.resolve([])
      : readBurnoutAdsets(supabase, clientId, todayStr).catch((err) => {
          console.warn(`[alerts/anomalies] ad sets for ${clientId} unreadable`, (err as Error)?.message);
          return [];
        });

  const [rows, ga4Rows] = await Promise.all([
    // A failed shared read just means reading our own window, as before.
    Promise.resolve(shared).catch(() => null).then(
      (window): Promise<Array<Record<string, unknown>>> | Array<Record<string, unknown>> =>
        rowsWithin(window, readStart, recentEnd) ??
        // Week-long chunks side by side (same rows, same order).
        fetchAllByDateChunks<Record<string, unknown>>(readStart, recentEnd, 7, (s, e) => (from, to) =>
          supabase
            .from("ads_daily")
            .select(ALERT_ADS_COLUMNS)
            .eq("client_id", clientId)
            .gte("date", s)
            .lte("date", e)
            .order("date", { ascending: true })
            .order("provider", { ascending: true })
            .order("campaign_id", { ascending: true })
            .range(from, to)
        )
    ),
    fetchAll<Record<string, unknown>>((from, to) =>
      supabase
        .from("ga4_daily")
        .select("date, sessions")
        .eq("client_id", clientId)
        .is("source_medium", null)
        .is("device_category", null)
        .is("page_path", null)
        .gte("date", readStart)
        .lte("date", recentEnd)
        .order("date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
    ),
  ]);

  // The 3-days-vs-14 checks (pure, shared with the demo) and the account
  // totals per day the streaks read.
  const { anomalies, streakDays } = scanChangeAnomalies(rows, ga4Rows, todayStr);

  anomalies.push(...(await ecomPromise));

  // ---- Streaks against the same weekday ----
  // One card per client. It replaces the 3-day alert of the same metric and
  // inherits its urgency, so the client never reads both.
  let out = anomalies;
  let streakCovers: StreakMetric[] = [];
  const sources = await streakSourcesPromise;
  if (sources && !sources.offSeason) {
    for (const [date, extra] of Object.entries(sources.days)) {
      streakDays[date] = { ...streakDays[date], ...extra };
    }
    const streak = buildStreakAlert({ today: todayStr, shop: sources.shop, days: streakDays });
    if (streak) {
      streakCovers = streak.covered;
      const merged = mergeStreak(anomalies, streak);
      out = merged.alerts;
      out.push({
        id: streak.id,
        severity: merged.severity ?? streak.severity,
        scope: "client",
        scopeLabel: streak.scopeLabel,
        metric: streak.label,
        direction: streak.direction,
        changePct: streak.changePct,
        title: streak.title,
        description: streak.description,
        why: streak.why,
        action: streak.action,
        streak: { start: streak.start, end: streak.end, days: streak.days },
      });
    }
  }

  // ---- Cost spikes per campaign (same weekday) ----
  // Each card replaces the campaign's older 3-days-vs-14 CPC alert. Not tied
  // to the season either: a campaign that spends is worth watching. A
  // detector this code can't run on odd data costs only these cards.
  try {
    for (const spike of findCostSpikes({ today: todayStr, campaigns: campaignSeries(rows) })) {
      if (spike.metric === "cpc" && streakCovers.includes("cpc")) {
        const accountSpend = spike.dates.reduce((sum, d) => sum + (streakDays[d]?.spend ?? 0), 0);
        if (accountSpend > 0 && spike.spend / accountSpend >= ACCOUNT_SHARE) continue;
      }
      const c = buildCostAlert(spike);
      const card = costSpikeAnomaly(c);
      card.severity = standIn(out, supersededByCost(c), c.severity);
      out.push(card);
    }
  } catch (err) {
    console.warn(`[alerts/anomalies] cost spikes for ${clientId} failed`, (err as Error)?.message);
  }

  // ---- Burned-out creatives per Meta ad set ----
  // A card says why the campaign's CTR fell (and what to do), so it
  // replaces that campaign's older 3-days-vs-14 CTR alert.
  try {
    for (const b of findBurnouts({ today: todayStr, adsets: await burnoutPromise })) {
      const c = buildBurnoutAlert(b);
      const card = burnoutAnomaly(c);
      card.severity = standIn(out, c.campaignId ? `camp-${c.campaignId}-ctr` : null, c.severity);
      out.push(card);
    }
  } catch (err) {
    console.warn(`[alerts/anomalies] burned-out creatives for ${clientId} failed`, (err as Error)?.message);
  }

  // ---- Ad account problems (statuses fetched by the syncs) ----
  // Blocked or unpaid accounts, rejected ads, budget-limited campaigns. Not
  // tied to the season: an account that stopped matters whenever it ran.
  try {
    for (const p of accountProblemAlerts({
      today: todayStr,
      nowMs: Date.now(),
      snapshots: await accountStatusPromise,
      campaignSpend: campaignSpendFromRows(rows, todayStr),
    })) {
      out.push(accountProblemAnomaly(p));
    }
  } catch (err) {
    console.warn(`[alerts/anomalies] account problems for ${clientId} failed`, (err as Error)?.message);
  }

  // ---- Products without stock or disapproved (Merchant Center) ----
  // Shops only (unknown type: the snapshot exists only for a shop). Not
  // tied to the season: an ad for a product nobody can buy is never right.
  try {
    const merchant = merchantProductAlert({
      today: todayStr,
      nowMs: Date.now(),
      snapshot: await merchantPromise,
      shop: sources ? sources.shop : null,
    });
    if (merchant) out.push(merchantProductAnomaly(merchant));
  } catch (err) {
    console.warn(`[alerts/anomalies] merchant products for ${clientId} failed`, (err as Error)?.message);
  }

  // ---- Same-day data-flow incidents ----
  // Not tied to the season: a broken tag or cart matters whenever the ads
  // run. Unknown client type reads as engagement: no sales words. A stored
  // state this code can't word costs only these cards, not the whole scan.
  const flowState = await flowStatePromise;
  let flowAlerts: ReturnType<typeof currentFlowAlerts> = [];
  try {
    flowAlerts = currentFlowAlerts(flowState, sources?.shop ?? false);
  } catch (err) {
    console.warn(`[alerts/anomalies] data-flow incidents for ${clientId} unreadable`, (err as Error)?.message);
  }
  for (const f of flowAlerts) {
    out.push({
      id: f.id,
      severity: f.severity,
      scope: "client",
      scopeLabel: f.scopeLabel,
      metric: f.label,
      direction: "down",
      changePct: f.changePct,
      title: f.title,
      description: f.description,
      why: f.why,
      action: f.action,
      intraday: { since: f.since, label: f.sinceLabel },
    });
  }

  // ---- "Dlaczego spadło?" ----
  // Same seasonal rule as the streaks: a seasonal shop out of its season is
  // quiet on purpose. Without the client's type there is no key result.
  let diagnosis: DropDiagnosis | null = null;
  if (options.diagnose !== false && sources && !sources.offSeason) {
    try {
      diagnosis = await loadDropDiagnosis({
        db: supabase,
        clientId,
        today: todayStr,
        shop: sources.shop,
        days: streakDays,
        rows,
        flowState,
        salesSource: sources.salesSource,
      });
    } catch (err) {
      console.warn(`[alerts/anomalies] drop diagnosis for ${clientId} failed`, (err as Error)?.message);
    }
  }

  const sorted = out
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        Math.abs(b.changePct) - Math.abs(a.changePct)
    )
    .slice(0, 25);
  return { anomalies: sorted, diagnosis };
}

/**
 * The change checks on rows already read: the last 3 full days against the
 * 14 before (account-wide and per campaign) for CPC, CTR, clicks, spend and
 * GA4 sessions, plus the account totals per day for the streaks. Pure - the
 * public demo (lib/demo/alerts.ts) runs its own days through it, so its
 * alerts follow the very rules and words live clients get.
 * `rows`: ads_daily-shaped (campaign_id, campaign_name, date,
 * spend_minor_units, clicks, impressions); `ga4Rows`: date, sessions.
 */
export function scanChangeAnomalies(
  rows: Array<Record<string, unknown>>,
  ga4Rows: Array<Record<string, unknown>>,
  todayStr: string
): { anomalies: Anomaly[]; streakDays: Record<string, DayTotals> } {
  const today = new Date(`${todayStr}T00:00:00`);
  const recentStart = fmtDate(subDays(today, RECENT_DAYS));
  const recentEnd = fmtDate(subDays(today, 1));
  const baseStart = fmtDate(subDays(today, RECENT_DAYS + BASE_DAYS));
  const baseEnd = fmtDate(subDays(today, RECENT_DAYS + 1));
  const inRecent = (d: string) => d >= recentStart && d <= recentEnd;
  const inBase = (d: string) => d >= baseStart && d <= baseEnd;

  const clientRecent = empty();
  const clientBase = empty();
  const campaigns = new Map<
    string,
    { name: string; recent: Agg; base: Agg }
  >();

  // Account totals per day for the streaks: a day with rows is a known day,
  // a day without any is a gap (never a zero).
  const streakDays: Record<string, DayTotals> = {};

  for (const r of rows) {
    const date = r.date as string;
    const spend = Number(r.spend_minor_units);
    const clicks = Number(r.clicks);
    const impressions = Number(r.impressions);
    const day = (streakDays[date] ??= {});
    day.spend = (day.spend ?? 0) + (spend || 0);
    day.clicks = (day.clicks ?? 0) + (clicks || 0);
    day.impressions = (day.impressions ?? 0) + (impressions || 0);
    const bucket = inRecent(date) ? "recent" : inBase(date) ? "base" : null;
    if (!bucket) continue;

    const c =
      campaigns.get(r.campaign_id as string) ??
      {
        name: (r.campaign_name as string) || (r.campaign_id as string),
        recent: empty(),
        base: empty(),
      };
    const target = bucket === "recent" ? c.recent : c.base;
    target.spend += spend;
    target.clicks += clicks;
    target.impressions += impressions;
    campaigns.set(r.campaign_id as string, c);

    const clientTarget = bucket === "recent" ? clientRecent : clientBase;
    clientTarget.spend += spend;
    clientTarget.clicks += clicks;
    clientTarget.impressions += impressions;
  }

  const anomalies: Anomaly[] = [];
  const pct = (n: number) => `${n > 0 ? "+" : ""}${(n * 100).toFixed(0)}%`;

  // ---- Account-wide checks ----
  const cpcCh = change(cpc(clientRecent) ?? 0, cpc(clientBase) ?? 0);
  if (cpcCh !== null && cpcCh >= 0.3) {
    anomalies.push({
      id: "client-cpc-up",
      severity: sev(cpcCh),
      scope: "client",
      scopeLabel: "Całe konto",
      metric: "CPC",
      direction: "up",
      changePct: cpcCh * 100,
      title: `Kliknięcie zdrożało ${pct(cpcCh)}`,
      description: `Średni koszt kliknięcia wzrósł do ${formatMoneyPLN(
        Math.round(cpc(clientRecent) ?? 0)
      )} (zwykle: ${formatMoneyPLN(Math.round(cpc(clientBase) ?? 0))}).`,
    });
  }

  // No impressions in the recent window means no CTR at all (ads paused or
  // not synced), not "klikalność spadła do 0,00%" - the clicks/spend checks
  // already speak for a stop.
  const recentCtr = ctr(clientRecent);
  const ctrCh = recentCtr === null ? null : change(recentCtr, ctr(clientBase) ?? 0);
  if (ctrCh !== null && ctrCh <= -0.3) {
    anomalies.push({
      id: "client-ctr-down",
      severity: sev(Math.abs(ctrCh)),
      scope: "client",
      scopeLabel: "Całe konto",
      metric: "CTR",
      direction: "down",
      changePct: ctrCh * 100,
      title: `Spadek klikalności ${pct(ctrCh)}`,
      description: `Klikalność spadła do ${formatPercent(ctr(clientRecent) ?? 0)} (zwykle: ${formatPercent(
        ctr(clientBase) ?? 0
      )}).`,
    });
  }

  const clicksCh = change(
    perDay(clientRecent.clicks, RECENT_DAYS),
    perDay(clientBase.clicks, BASE_DAYS)
  );
  if (clicksCh !== null && clicksCh <= -0.4) {
    anomalies.push({
      id: "client-clicks-down",
      severity: sev(Math.abs(clicksCh)),
      scope: "client",
      scopeLabel: "Całe konto",
      metric: "Kliknięcia",
      direction: "down",
      changePct: clicksCh * 100,
      title: `Spadek kliknięć ${pct(clicksCh)}`,
      description: `Dzienne kliknięcia spadły względem ostatnich 2 tygodni.`,
    });
  }

  const spendCh = change(
    perDay(clientRecent.spend, RECENT_DAYS),
    perDay(clientBase.spend, BASE_DAYS)
  );
  if (spendCh !== null && Math.abs(spendCh) >= 0.5) {
    anomalies.push({
      id: "client-spend",
      severity: sev(Math.abs(spendCh)),
      scope: "client",
      scopeLabel: "Całe konto",
      metric: "Wydatki",
      direction: spendCh > 0 ? "up" : "down",
      changePct: spendCh * 100,
      title: `${spendCh > 0 ? "Skok" : "Spadek"} wydatków ${pct(spendCh)}`,
      description: `Dzienne wydatki ${spendCh > 0 ? "wzrosły" : "spadły"} względem ostatnich 2 tygodni.`,
    });
  }

  // GA4 sessions
  // Per day WITH a GA4 row: a day missing from ga4_daily is a sync gap (token
  // expired, property switched), not zero visits - dividing it in as 0 told
  // the client "Spadek ruchu -100%" while the site was fine.
  let ga4Recent = 0;
  let ga4Base = 0;
  const recentDays = new Set<string>();
  const baseDays = new Set<string>();
  for (const r of ga4Rows) {
    const d = r.date as string;
    const s = Number(r.sessions);
    const day = (streakDays[d] ??= {});
    day.sessions = (day.sessions ?? 0) + (s || 0);
    if (inRecent(d)) {
      ga4Recent += s;
      recentDays.add(d);
    } else if (inBase(d)) {
      ga4Base += s;
      baseDays.add(d);
    }
  }
  const sessCh =
    recentDays.size > 0 && baseDays.size > 0
      ? change(perDay(ga4Recent, recentDays.size), perDay(ga4Base, baseDays.size))
      : null;
  if (sessCh !== null && sessCh <= -0.4 && ga4Base > 0) {
    anomalies.push({
      id: "client-sessions-down",
      severity: sev(Math.abs(sessCh)),
      scope: "client",
      scopeLabel: "Ruch na stronie",
      metric: "Sesje",
      direction: "down",
      changePct: sessCh * 100,
      title: `Spadek ruchu ${pct(sessCh)}`,
      description: `Dzienne wizyty na stronie wyraźnie spadły względem ostatnich 2 tygodni.`,
    });
  }

  // ---- Per-campaign checks ----
  // Only campaigns STILL running (spending now) that were also active before —
  // we care about in-flight degradation, not campaigns someone paused on purpose.
  for (const [id, c] of campaigns) {
    if (c.recent.spend < MIN_CAMPAIGN_SPEND || c.base.spend < MIN_CAMPAIGN_SPEND)
      continue;

    // Sudden drop in clicks while still spending ("nie dowozi").
    const clicksCampCh = change(
      perDay(c.recent.clicks, RECENT_DAYS),
      perDay(c.base.clicks, BASE_DAYS)
    );
    if (clicksCampCh !== null && clicksCampCh <= -0.5) {
      anomalies.push({
        id: `camp-${id}-clicks`,
        severity: sev(Math.abs(clicksCampCh)),
        scope: "campaign",
        scopeLabel: c.name,
        metric: "Kliknięcia",
        direction: "down",
        changePct: clicksCampCh * 100,
        title: `Spadek kliknięć ${pct(clicksCampCh)}`,
        description: `Kampania wciąż wydaje, ale dzienne kliknięcia mocno spadły względem ostatnich 2 tygodni.`,
      });
    }

    const ccpc = change(cpc(c.recent) ?? 0, cpc(c.base) ?? 0);
    if (ccpc !== null && ccpc >= 0.4) {
      anomalies.push({
        id: `camp-${id}-cpc`,
        severity: sev(ccpc),
        scope: "campaign",
        scopeLabel: c.name,
        metric: "CPC",
        direction: "up",
        changePct: ccpc * 100,
        title: `Kliknięcie zdrożało ${pct(ccpc)}`,
        description: `Koszt kliknięcia wzrósł do ${formatMoneyPLN(Math.round(cpc(c.recent) ?? 0))} (zwykle: ${formatMoneyPLN(
          Math.round(cpc(c.base) ?? 0)
        )}).`,
      });
    }

    const campCtr = ctr(c.recent);
    const cctr = campCtr === null ? null : change(campCtr, ctr(c.base) ?? 0);
    if (cctr !== null && cctr <= -0.4) {
      anomalies.push({
        id: `camp-${id}-ctr`,
        severity: sev(Math.abs(cctr)),
        scope: "campaign",
        scopeLabel: c.name,
        metric: "CTR",
        direction: "down",
        changePct: cctr * 100,
        title: `Spadek klikalności ${pct(cctr)}`,
        description: `Klikalność spadła do ${formatPercent(ctr(c.recent) ?? 0)} (zwykle: ${formatPercent(
          ctr(c.base) ?? 0
        )}).`,
      });
    }
  }

  return { anomalies, streakDays };
}

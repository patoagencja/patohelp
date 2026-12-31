// "Rok temu w tym okresie": how last year's edition of an occasion went for
// this client, from stored daily totals. Pure and import-free so it can be
// unit tested; the loader (year-ago-load.ts) feeds it.

// Import-free on purpose (Node's type stripping runs the tests and app
// modules can't name sibling files with ".ts"): the caller passes last
// year's occurrence, and the two date helpers are repeated here.

const MS_DAY = 86_400_000;
const utc = (iso: string) =>
  Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const addDays = (iso: string, days: number) => new Date(utc(iso) + days * MS_DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / MS_DAY);

/** The part of an occurrence (lib/calendar/events) this module needs. */
export type PastOccurrence = {
  day: string;
  start: string;
  end: string;
  phases: Array<{ key: string; start: string }>;
};

/** What the headline number counts: shops in sales, everyone else in visits or clicks. */
export type PrimaryKind = "sales" | "sessions" | "clicks";

export type YearAgoDay = {
  date: string;
  /** Sales in grosze, sessions or clicks - whatever `PrimaryKind` says. */
  primary: number;
  /** Ad spend, grosze. */
  spend: number;
  clicks: number;
};

export type YearAgo = {
  /** The edition compared (e.g. 2026 for Walentynki 2027). */
  year: number;
  windowStart: string;
  windowEnd: string;
  kind: PrimaryKind;
  /** Average day in the window against a usual day before it, %; null when the baseline is too thin. */
  liftPct: number | null;
  bestDay: { date: string; value: number } | null;
  /** Average daily ad spend against a usual day, %. */
  spendPct: number | null;
  /** Cost per click against a usual day, %. */
  cpcPct: number | null;
};

/** A usual day: the median of this many days before the campaign start. */
export const BASELINE_DAYS = 56;
/** Fewer days with data than this and there is no "usual day" to compare with. */
export const MIN_BASELINE_DAYS = 14;
/** Long occasions (seasons, sales) are compared on their first four weeks. */
export const MAX_WINDOW_DAYS = 28;
/** Below this many clicks on either side CPC is noise. */
export const MIN_CPC_CLICKS = 50;

export type YearAgoWindow = { year: number; baselineStart: string; windowStart: string; windowEnd: string };

/**
 * The windows for last year's edition `prev`: compared from its campaign
 * start (the "Start kampanii" phase - when the extra demand begins) to its
 * last day, at most four weeks; the baseline is the eight weeks before.
 */
export function yearAgoWindow(prev: PastOccurrence): YearAgoWindow {
  const launch = prev.phases.find((p) => p.key === "start")?.start ?? prev.start;
  const capped = addDays(launch, MAX_WINDOW_DAYS - 1);
  return {
    year: Number(prev.day.slice(0, 4)),
    baselineStart: addDays(launch, -BASELINE_DAYS),
    windowStart: launch,
    windowEnd: prev.end < capped ? prev.end : capped,
  };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function pct(value: number, base: number): number {
  return Math.round((value / base - 1) * 100);
}

/**
 * The comparison for one window, or null when last year's window has too
 * little data (history not synced that far back, client connected later).
 * Days missing from `days` count as no data, not as zero.
 */
export function computeYearAgo(win: YearAgoWindow, days: YearAgoDay[], kind: PrimaryKind): YearAgo | null {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const inRange = (start: string, end: string) => {
    const out: YearAgoDay[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const row = byDate.get(d);
      if (row) out.push(row);
    }
    return out;
  };

  const windowLen = daysBetween(win.windowStart, win.windowEnd) + 1;
  const windowDays = inRange(win.windowStart, win.windowEnd).filter((d) => d.primary > 0);
  if (windowDays.length * 2 < windowLen) return null;

  const baseDays = inRange(win.baselineStart, addDays(win.windowStart, -1));
  const basePrimary = baseDays.filter((d) => d.primary > 0).map((d) => d.primary);
  const avgPrimary = windowDays.reduce((s, d) => s + d.primary, 0) / windowDays.length;
  const liftPct =
    basePrimary.length >= MIN_BASELINE_DAYS && median(basePrimary) > 0 ? pct(avgPrimary, median(basePrimary)) : null;

  const best = windowDays.reduce((a, b) => (b.primary > a.primary ? b : a));

  const baseSpend = baseDays.filter((d) => d.spend > 0).map((d) => d.spend);
  const windowSpendDays = windowDays.filter((d) => d.spend > 0);
  const spendPct =
    baseSpend.length >= MIN_BASELINE_DAYS && windowSpendDays.length > 0
      ? pct(windowSpendDays.reduce((s, d) => s + d.spend, 0) / windowSpendDays.length, median(baseSpend))
      : null;

  const sum = (list: YearAgoDay[], k: "spend" | "clicks") => list.reduce((s, d) => s + d[k], 0);
  const baseClicks = sum(baseDays, "clicks");
  const winClicks = sum(windowDays, "clicks");
  const cpcPct =
    baseClicks >= MIN_CPC_CLICKS && winClicks >= MIN_CPC_CLICKS && sum(baseDays, "spend") > 0 && sum(windowDays, "spend") > 0
      ? pct(sum(windowDays, "spend") / winClicks, sum(baseDays, "spend") / baseClicks)
      : null;

  return {
    year: win.year,
    windowStart: win.windowStart,
    windowEnd: win.windowEnd,
    kind,
    liftPct,
    bestDay: { date: best.date, value: best.primary },
    spendPct,
    cpcPct,
  };
}

/** What the loader read for the span: stored daily totals, nothing per campaign or product. */
export type YearAgoInputs = {
  /** The span read, inclusive; every day in it gets a YearAgoDay. */
  start: string;
  end: string;
  isShop: boolean;
  /** Ad totals per day and platform (summed per day here). */
  ads: ReadonlyArray<{ date: string; spend: number; clicks: number }>;
  /** GA4 daily-total rows (summed per day here); revenue 0 for engagement clients. */
  ga4: ReadonlyArray<{ date: string; sessions: number; revenue: number }>;
  /** The shop's own revenue per day it reported ([] when there is no shop feed). */
  shop: ReadonlyArray<{ date: string; revenue: number }>;
};

/**
 * Every day of the span as the cards measure it, and what the headline
 * counts: shops in their own sales (then GA4 revenue, then visits),
 * everyone else in visits (then ad clicks) - engagement clients never get
 * sales words. A day without rows is a zero day, as on the overview's chart.
 */
export function yearAgoDays(input: YearAgoInputs): { kind: PrimaryKind; days: YearAgoDay[] } {
  const ads = new Map<string, { spend: number; clicks: number }>();
  for (const r of input.ads) {
    if (r.date < input.start || r.date > input.end) continue;
    const t = ads.get(r.date);
    if (t) {
      t.spend += r.spend;
      t.clicks += r.clicks;
    } else ads.set(r.date, { spend: r.spend, clicks: r.clicks });
  }
  const ga4 = new Map<string, { sessions: number; revenue: number }>();
  for (const r of input.ga4) {
    if (r.date < input.start || r.date > input.end) continue;
    const t = ga4.get(r.date);
    if (t) {
      t.sessions += r.sessions;
      t.revenue += r.revenue;
    } else ga4.set(r.date, { sessions: r.sessions, revenue: r.revenue });
  }
  const shopRevenue = new Map(input.shop.map((d) => [d.date, d.revenue]));

  const trend: Array<{ date: string; spend: number; clicks: number; sessions: number; revenue: number }> = [];
  for (let d = input.start; d <= input.end; d = addDays(d, 1)) {
    trend.push({
      date: d,
      spend: ads.get(d)?.spend ?? 0,
      clicks: ads.get(d)?.clicks ?? 0,
      sessions: ga4.get(d)?.sessions ?? 0,
      revenue: ga4.get(d)?.revenue ?? 0,
    });
  }
  const total = (pick: (t: (typeof trend)[number]) => number) => trend.reduce((s, t) => s + pick(t), 0);
  const kind: PrimaryKind = input.isShop
    ? shopRevenue.size > 0 || total((t) => t.revenue) > 0
      ? "sales"
      : "sessions"
    : total((t) => t.sessions) > 0
      ? "sessions"
      : "clicks";

  const days = trend.map((t) => ({
    date: t.date,
    primary:
      kind === "sales"
        ? shopRevenue.size > 0
          ? (shopRevenue.get(t.date) ?? 0)
          : t.revenue
        : kind === "sessions"
          ? t.sessions
          : t.clicks,
    spend: t.spend,
    clicks: t.clicks,
  }));
  return { kind, days };
}

/** "+38%", "-12%", "bez zmian" (within ±2%). */
export function signedPct(n: number): string {
  if (Math.abs(n) <= 2) return "bez zmian";
  return `${n > 0 ? "+" : "−"}${Math.abs(n)}%`;
}

/** The first day and last day any of `wins` needs, or null for none. */
export function spanOf(wins: YearAgoWindow[]): { start: string; end: string } | null {
  if (wins.length === 0) return null;
  return {
    start: wins.reduce((m, w) => (w.baselineStart < m ? w.baselineStart : m), wins[0].baselineStart),
    end: wins.reduce((m, w) => (w.windowEnd > m ? w.windowEnd : m), wins[0].windowEnd),
  };
}

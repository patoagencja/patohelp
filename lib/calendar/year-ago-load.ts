import { loadDashboardData } from "@/lib/dashboard/metrics";
import { getShopSales } from "@/lib/shop/sales";

import { EVENTS, addDays, occurrence, type Occurrence } from "./events";
import { computeYearAgo, spanOf, yearAgoWindow, type PrimaryKind, type YearAgo, type YearAgoDay } from "./year-ago";

/** Older than this the sync keeps no history, so it isn't worth reading. */
const MAX_LOOKBACK_DAYS = 480;

/**
 * Last year's numbers for the given occasions, keyed by `${id}-${day}`.
 * One read of stored daily totals over the span the windows need (the
 * overview's own loader, cached per sync stamp) - never the ad platforms.
 * Shops are measured in their own sales (then GA4 revenue), everyone else
 * in visits (then ad clicks): engagement clients never get sales words.
 * Call ONLY with a client id resolved through RLS (getClientBySlug).
 */
export async function loadYearAgo(
  clientId: string,
  isShop: boolean,
  today: string,
  occurrences: Occurrence[]
): Promise<Record<string, YearAgo>> {
  const wins = occurrences
    .flatMap((occ) => {
      const def = EVENTS.find((e) => e.id === occ.id);
      if (!def) return [];
      const win = yearAgoWindow(occurrence(def, Number(occ.day.slice(0, 4)) - 1));
      return win.windowEnd < today ? [{ occ, win }] : [];
    });
  const span = spanOf(wins.map((w) => w.win));
  if (!span) return {};
  const floor = addDays(today, -MAX_LOOKBACK_DAYS);
  const start = span.start < floor ? floor : span.start;
  if (start > span.end) return {};

  const [data, shop] = await Promise.all([
    loadDashboardData(clientId, "30d", start, span.end),
    // A failed or missing shop table falls back to GA4.
    isShop ? getShopSales(clientId, start, span.end).catch(() => null) : Promise.resolve(null),
  ]);

  const shopRevenue = new Map((shop?.available ? shop.days : []).map((d) => [d.date, d.revenue]));
  const total = (pick: (t: (typeof data.trend)[number]) => number) => data.trend.reduce((s, t) => s + pick(t), 0);
  const kind: PrimaryKind = isShop
    ? shopRevenue.size > 0 || total((t) => t.revenueMinorUnits) > 0
      ? "sales"
      : "sessions"
    : total((t) => t.sessions) > 0
      ? "sessions"
      : "clicks";

  const days: YearAgoDay[] = data.trend.map((t) => ({
    date: t.date,
    primary:
      kind === "sales"
        ? shopRevenue.size > 0
          ? (shopRevenue.get(t.date) ?? 0)
          : t.revenueMinorUnits
        : kind === "sessions"
          ? t.sessions
          : t.clicks,
    spend: t.spendMinorUnits,
    clicks: t.clicks,
  }));

  const out: Record<string, YearAgo> = {};
  for (const { occ, win } of wins) {
    const r = computeYearAgo(win, days, kind);
    if (r) out[`${occ.id}-${occ.day}`] = r;
  }
  return out;
}

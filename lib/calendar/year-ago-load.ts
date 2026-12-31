import type { SupabaseClient } from "@supabase/supabase-js";

import { getAdsDayTotals } from "@/lib/dashboard/ads-totals";
import { syncCached } from "@/lib/dashboard/sync-cache";
import { shopPushStamp } from "@/lib/season/load";
import { getShopDayTotals } from "@/lib/shop/sales";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAll } from "@/lib/supabase/fetch-all";

import { EVENTS, addDays, occurrence, type Occurrence } from "./events";
import { computeYearAgo, spanOf, yearAgoDays, yearAgoWindow, type PrimaryKind, type YearAgo, type YearAgoDay } from "./year-ago";

/** Older than this the sync keeps no history, so it isn't worth reading. */
const MAX_LOOKBACK_DAYS = 480;

type Ga4DayRow = { date: string; sessions: number | string | null; revenue_minor_units?: number | string | null };

/** GA4 daily totals (dimension columns null) over [start, end], as the overview reads them. */
async function readGa4DayTotals(db: SupabaseClient, clientId: string, start: string, end: string) {
  const read = (columns: string) =>
    fetchAll<Ga4DayRow>((from, to) =>
      db
        .from("ga4_daily")
        .select(columns)
        .eq("client_id", clientId)
        .is("source_medium", null)
        .is("device_category", null)
        .is("page_path", null)
        .gte("date", start)
        .lte("date", end)
        .order("date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
        .overrideTypes<Ga4DayRow[], { merge: false }>()
    );
  // Revenue columns arrive with migration 0016; without them, visits only.
  const rows = await read("date, sessions, revenue_minor_units").catch(() => read("date, sessions"));
  return rows.map((r) => ({
    date: String(r.date).slice(0, 10),
    sessions: Number(r.sessions),
    revenue: Number(r.revenue_minor_units ?? 0),
  }));
}

/**
 * The span's days from stored daily totals: ads per day and platform
 * (ads_daily_totals), GA4's daily totals and, for shops, the shop's own
 * daily revenue - three narrow reads, nothing per campaign or product.
 */
async function readYearAgoDays(
  clientId: string,
  isShop: boolean,
  start: string,
  end: string
): Promise<{ kind: PrimaryKind; days: YearAgoDay[] }> {
  const admin = createAdminClient();
  const [ads, ga4, shop] = await Promise.all([
    getAdsDayTotals(admin, clientId, start, end),
    readGa4DayTotals(admin, clientId, start, end),
    // A failed or missing shop table falls back to GA4.
    isShop ? getShopDayTotals(clientId, start, end).catch(() => null) : Promise.resolve(null),
  ]);
  return yearAgoDays({
    start,
    end,
    isShop,
    ads,
    ga4,
    shop: shop?.available ? shop.days : [],
  });
}

/**
 * Last year's numbers for the given occasions, keyed by `${id}-${day}`.
 * One read of stored daily totals over the span the windows need, cached
 * per sync stamp (and, for shops, the last shop push: those don't move the
 * sync stamp) - never the ad platforms. It used to borrow the overview's
 * loader over a custom ~year-long range: campaign totals, chart markers
 * and the comparison period were read and computed for a page that only
 * needs four numbers a day, and the shop's every product row was read on
 * every view.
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

  const shopStamp = isShop ? await shopPushStamp(clientId) : null;
  const { kind, days } = await syncCached("year-ago-v1", clientId, [start, span.end, isShop, shopStamp], () =>
    readYearAgoDays(clientId, isShop, start, span.end)
  );

  const out: Record<string, YearAgo> = {};
  for (const { occ, win } of wins) {
    const r = computeYearAgo(win, days, kind);
    if (r) out[`${occ.id}-${occ.day}`] = r;
  }
  return out;
}

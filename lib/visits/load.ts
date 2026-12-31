import { getAdsDayTotals } from "@/lib/dashboard/ads-totals";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { createClient } from "@/lib/supabase/server";
import type { RecapDay } from "@/lib/visits/recap";

/**
 * Daily totals since the last visit for the recap strip: ads of every
 * platform plus GA4's daily totals (orders and sales for shops only;
 * engagement clients never read the revenue columns). Read through RLS,
 * and only on the load where a recap is due - a few rows a day, at most
 * RECAP_MAX_GAP_DAYS of them.
 */
export async function loadRecapDays(
  clientId: string,
  from: string,
  to: string,
  ecommerce: boolean
): Promise<RecapDay[]> {
  const db = createClient();
  const [ads, ga4] = await Promise.all([
    getAdsDayTotals(db, clientId, from, to),
    fetchAll<Record<string, unknown>>(
      (start, end) =>
        db
          .from("ga4_daily")
          // The cast only quiets the select-string parser; rows are read loosely.
          .select(
            (ecommerce
              ? "date, sessions, revenue_minor_units, transactions"
              : "date, sessions") as "date, sessions, revenue_minor_units, transactions"
          )
          .eq("client_id", clientId)
          // Daily totals only: the source/device/page rows would double count.
          .is("source_medium", null)
          .is("device_category", null)
          .is("page_path", null)
          .gte("date", from)
          .lte("date", to)
          .order("date", { ascending: true })
          .order("id", { ascending: true })
          .range(start, end),
      // The strip streams in above the page; it must not queue the page's reads.
      { lane: "background" }
    ),
  ]);

  const byDate = new Map<string, RecapDay>();
  const at = (date: string) => {
    let d = byDate.get(date);
    if (!d) {
      d = { date, spend: 0, clicks: 0, sessions: 0, orders: 0, revenue: 0 };
      byDate.set(date, d);
    }
    return d;
  };
  for (const t of ads) {
    const d = at(t.date);
    d.spend += t.spend;
    d.clicks += t.clicks;
  }
  for (const r of ga4) {
    const d = at(String(r.date).slice(0, 10));
    d.sessions += Number(r.sessions ?? 0) || 0;
    if (ecommerce) {
      d.orders += Number(r.transactions ?? 0) || 0;
      d.revenue += Number(r.revenue_minor_units ?? 0) || 0;
    }
  }
  return Array.from(byDate.values());
}

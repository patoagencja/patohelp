import { DailyNetPageView } from "@/components/dashboard/daily-net/daily-net-page";
import {
  buildDailyNetView,
  datesBetween,
  mergeDayInputs,
  parseCompareMode,
  readWindows,
  resolveNetRange,
  yearsOf,
} from "@/lib/daily-net/calc";
import { cellKey } from "@/lib/daily-net/paste";
import { DEMO_PRODUCTS } from "@/lib/demo/brand";
import { blackFridayOf, demoRng, type DemoSource } from "@/lib/demo/source";
import { getDemoSource } from "@/lib/demo/profile/store";
import { buildNetProfit, type NetProfitSettings, profitRowsOf } from "@/lib/net-profit/calc";
import { buildMarginIndex, dayMixes, type MarginRule, matchSummary, type ProductSaleRow } from "@/lib/net-profit/margins";
import type { NetProfitData } from "@/lib/net-profit/types";

// Public showcase of "Wynik dzień po dniu": the live page's view, fed by the
// demo source (the same days every /demo-full page reads), with a couple of
// sample hand-entered channels shown read-only.
export const dynamic = "force-dynamic";

/** Sample Pinterest and Bing costs: a small, steady share of the day's ads. */
function sampleManualCosts(src: DemoSource, windows: Array<{ start: string; end: string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const w of windows) {
    // Typed in after the day ends, as the shop does in its sheet.
    for (const date of datesBetween(w.start, w.end < src.today ? w.end : src.today)) {
      if (date >= src.today) continue;
      const d = src.day(date);
      if (!d) continue;
      const r = demoRng(`demo-manual:${date}`);
      // Whole złoty, like a sheet.
      out[cellKey(date, "pinterest")] = Math.round((d.spend * 0.035 * (0.8 + r() * 0.4)) / 100) * 100;
      if (new Date(`${date}T12:00:00Z`).getUTCDay() % 6 !== 0) {
        out[cellKey(date, "bing")] = Math.round((d.spend * 0.015 * (0.8 + r() * 0.4)) / 100) * 100;
      }
    }
  }
  return out;
}

// "Zysk netto" in the demo: an electronics shop's typical rates and a sample
// margins file for its best sellers (low on TVs, laptops and phones, higher
// on accessories), shown read-only. Two cheap accessories sell without a
// margin in the file, so the coverage line has something to say.
const DEMO_SETTINGS: NetProfitSettings = { marginPct: 25, vatPct: 23, feePct: 1.2, returnPct: 5 };
const DEMO_MARGINS = [17, 21, 30, 38, 12, 34, 28, 19, 11, 23];
const DEMO_RULES: MarginRule[] = DEMO_PRODUCTS.map((p, i) => ({ product: p.name, marginPct: DEMO_MARGINS[i] ?? 20 }));
const DEMO_UNLISTED = ["Kabel HDMI 2.1, 2 m", "Uchwyt ścienny do telewizora"];

/** The day's revenue split across the best sellers by the source's shares, the rest across two accessories. */
function sampleProductRows(src: DemoSource, revenue: Record<string, number>): ProductSaleRow[] {
  const out: ProductSaleRow[] = [];
  const shares = src.products.slice(0, DEMO_PRODUCTS.length);
  for (const [date, total] of Object.entries(revenue)) {
    let left = total;
    shares.forEach((s, i) => {
      const v = Math.round(total * src.productsCoverage * s.revenueShare);
      left -= v;
      out.push({ date, product: DEMO_PRODUCTS[i].name, revenue: v });
    });
    const a = Math.round(Math.max(0, left) * 0.6);
    out.push({ date, product: DEMO_UNLISTED[0], revenue: a }, { date, product: DEMO_UNLISTED[1], revenue: Math.max(0, left) - a });
  }
  return out;
}

function demoNetProfit(
  src: DemoSource,
  view: ReturnType<typeof buildDailyNetView>,
  revenue: Record<string, number>,
  range: { start: string; end: string }
): NetProfitData {
  const index = buildMarginIndex(DEMO_RULES);
  const rows = sampleProductRows(src, revenue);
  const summary = matchSummary(
    rows.filter((r) => r.date >= range.start && r.date <= range.end),
    index,
    300
  );
  return {
    view: buildNetProfit(profitRowsOf(view.rows), dayMixes(rows, index), DEMO_SETTINGS),
    products: summary.productCount ? summary : null,
    config: {
      settings: DEMO_SETTINGS,
      marginAvailable: true,
      storeOk: true,
      file: { fileName: "marze-produktow.csv", uploadedAt: `${src.dataStart}T09:00:00Z`, rules: DEMO_RULES.length, products: DEMO_RULES.length, categories: 0 },
    },
  };
}

export default async function DemoWynikPage({
  searchParams,
}: {
  searchParams: { range?: string; from?: string; to?: string; cmp?: string };
}) {
  const src = await getDemoSource();
  const today = src.today;
  // The demo has no season (it is shown to every prospect): this month by default.
  const range = resolveNetRange({ range: searchParams.range, from: searchParams.from, to: searchParams.to, today, season: null });
  const mode = parseCompareMode(searchParams.cmp);
  const windows = readWindows(range);
  const manual = sampleManualCosts(src, windows);

  const revenue: Record<string, number> = {};
  const api: Record<string, { meta: number; google: number }> = {};
  for (const w of windows) {
    for (const date of datesBetween(w.start, w.end)) {
      const d = src.day(date);
      if (!d) continue;
      if (d.hasSales) revenue[date] = d.revenue;
      api[date] = { meta: d.meta.spend, google: d.google.spend };
    }
  }
  const days = mergeDayInputs(revenue, api, manual);

  const view = buildDailyNetView(range, mode, today, days, yearsOf(range).map(blackFridayOf));
  const rangeValues = Object.fromEntries(
    Object.entries(manual).filter(([key]) => key.slice(0, 10) >= range.start && key.slice(0, 10) <= range.end)
  );

  return (
    <DailyNetPageView
      view={view}
      range={range}
      mode={mode}
      base="/demo-full"
      seasonLabel={null}
      shop={{ available: true, first: src.dataStart, last: today }}
      manual={{ available: true, values: rangeValues }}
      tiktokApiDates={[]}
      isAgency={false}
      exportClient="demo"
      readOnlyNote="W wersji demo kosztów nie da się zapisać - to przykładowe kwoty z Pinteresta i Binga. W panelu sklepu wpisujesz je albo wklejasz prosto z arkusza."
      netProfit={{
        data: demoNetProfit(src, view, revenue, range),
        readOnlyNote:
          "W wersji demo to przykładowe stawki sklepu z elektroniką i przykładowy plik z marżami. W panelu sklepu zmienia je agencja albo sklep - wpisuje stawki i wgrywa plik CSV.",
      }}
      padded={false}
    />
  );
}

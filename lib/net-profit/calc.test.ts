import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildNetProfit,
  checkSettings,
  coverageText,
  dayProfit,
  DEFAULT_SETTINGS,
  formulaText,
  methodNotes,
  netProfitYearAgo,
  parsePctInput,
  pctInputValue,
  storedRates,
  sumProfits,
} from "./calc.ts";

const S = { marginPct: 40, vatPct: 23, feePct: 1.5, returnPct: 5 };

test("a day: VAT off, margin on net sales, returns, fees and ads - parts add up exactly", () => {
  // 12 300 zł gross, 1 000 zł ads.
  const d = dayProfit(1_230_000, 100_000, null, S);
  assert.equal(d.vat, 230_000); // 12 300 / 1.23 = 10 000 net
  assert.equal(d.productCost, 600_000); // 60% of net sales
  assert.equal(d.returns, 20_000); // 5% of the 4 000 zł margin
  assert.equal(d.fees, 18_450); // 1.5% of the gross 12 300
  assert.equal(d.net, 400_000 - 20_000 - 18_450 - 100_000);
  assert.equal(d.revenue - d.vat - d.productCost - d.returns - d.fees - d.ads, d.net);
  assert.equal(d.ruledRevenue, 0);
});

test("the formula in the brief: revenue x margin - ads - fees - returns (no VAT case)", () => {
  const d = dayProfit(1_000_00, 200_00, null, { marginPct: 50, vatPct: 0, feePct: 2, returnPct: 10 });
  // 1 000 x 50% = 500; returns 10% of it = 50; fees 2% of 1 000 = 20; ads 200.
  assert.equal(d.vat, 0);
  assert.equal(d.net, 500_00 - 50_00 - 20_00 - 200_00);
});

test("product margins from the file replace the default for their part of the day", () => {
  const s = { marginPct: 40, vatPct: 0, feePct: 0, returnPct: 0 };
  // 600 zł of the day's 1 000 zł has a 60% margin; the other 400 zł the default 40%.
  const d = dayProfit(1_000_00, 0, { ruledRevenue: 600_00, ruledProfit: 360_00 }, s);
  assert.equal(d.net, 360_00 + 160_00);
  assert.equal(d.ruledRevenue, 600_00);
  // A mix bigger than the day (can't happen, but) is clamped, profit scaled with it.
  const over = dayProfit(500_00, 0, { ruledRevenue: 1_000_00, ruledProfit: 600_00 }, s);
  assert.equal(over.ruledRevenue, 500_00);
  assert.equal(over.net, 300_00);
});

test("rounding stays per part and per day: the identity holds on awkward amounts", () => {
  for (const revenue of [1, 99, 12_345, 987_654_321]) {
    const d = dayProfit(revenue, 777, { ruledRevenue: Math.floor(revenue / 3), ruledProfit: revenue / 7 }, { marginPct: 33.33, vatPct: 23, feePct: 1.29, returnPct: 7.5 });
    assert.equal(d.revenue - d.vat - d.productCost - d.returns - d.fees - d.ads, d.net);
    for (const v of [d.vat, d.productCost, d.returns, d.fees, d.net]) assert.ok(Number.isInteger(v));
  }
});

test("the view: days without sales are skipped, today shows but stays out of the total", () => {
  const rows = [
    { date: "2026-12-01", revenue: 1_230_000, ads: 100_000, partial: false },
    { date: "2026-12-02", revenue: null, ads: 50_000, partial: false },
    { date: "2026-12-03", revenue: 246_000, ads: 300_000, partial: false },
    { date: "2026-12-04", revenue: 123_000, ads: 10_000, partial: true },
  ];
  const v = buildNetProfit(rows, {}, S);
  assert.ok(v);
  assert.deepEqual(Object.keys(v.byDate), ["2026-12-01", "2026-12-03", "2026-12-04"]);
  assert.equal(v.total.days, 2);
  assert.equal(v.total.revenue, 1_230_000 + 246_000);
  // The day without sales doesn't add its ads as a loss (as "Zostaje po reklamach").
  assert.equal(v.total.ads, 400_000);
  assert.equal(v.total.net, v.byDate["2026-12-01"].net + v.byDate["2026-12-03"].net);
  assert.ok(v.byDate["2026-12-03"].net < 0);
  assert.equal(Math.round((v.blendedMarginPct ?? 0) * 100) / 100, 40);
  assert.equal(v.netShare, v.total.net / v.total.revenue);
});

test("no default margin, no net profit", () => {
  assert.equal(buildNetProfit([{ date: "2026-12-01", revenue: 100, ads: 0, partial: false }], {}, DEFAULT_SETTINGS), null);
  const none = buildNetProfit([], {}, S);
  assert.ok(none);
  assert.equal(none.netShare, null);
  assert.equal(none.blendedMarginPct, null);
  assert.deepEqual(sumProfits([]), { days: 0, revenue: 0, vat: 0, productCost: 0, returns: 0, fees: 0, ads: 0, net: 0, ruledRevenue: 0 });
});

test("percent inputs and the settings check", () => {
  assert.equal(parsePctInput(""), null);
  assert.equal(parsePctInput(" 1,5 % "), 1.5);
  assert.equal(parsePctInput("23"), 23);
  assert.equal(parsePctInput("-1"), undefined);
  assert.equal(parsePctInput("abc"), undefined);
  assert.equal(pctInputValue(1.5), "1,5");
  assert.equal(pctInputValue(null), "");
  assert.equal(pctInputValue(1234.5), "1234,5");

  assert.deepEqual(checkSettings({ marginPct: 45, vatPct: null, feePct: 1.5, returnPct: null }), {
    ok: true,
    settings: { marginPct: 45, vatPct: 23, feePct: 1.5, returnPct: 0 },
  });
  // An empty margin switches net profit off; it is not an error.
  assert.equal(checkSettings({ marginPct: null, vatPct: 23, feePct: 0, returnPct: 0 }).ok, true);
  const bad = checkSettings({ marginPct: 0, vatPct: 40, feePct: undefined, returnPct: 90 });
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(!bad.ok ? bad.errors : {}).sort(), ["feePct", "marginPct", "returnPct", "vatPct"]);
  assert.match(!bad.ok ? bad.errors.marginPct ?? "" : "", /od 0,1 do 100/);
});

test("stored rates: odd payloads fall back to the defaults", () => {
  assert.deepEqual(storedRates(null), { vatPct: 23, feePct: 0, returnPct: 0 });
  assert.deepEqual(storedRates({ vatPct: 0, feePct: 2.5, returnPct: "7" }), { vatPct: 0, feePct: 2.5, returnPct: 0 });
  assert.deepEqual(storedRates({ vatPct: 99 }), { vatPct: 23, feePct: 0, returnPct: 0 });
});

test("the plain line names this shop's rates and leaves out what is zero", () => {
  assert.equal(
    formulaText({ marginPct: 40, vatPct: 23, feePct: 1.5, returnPct: 4 }),
    "Zysk netto = przychód bez VAT (23%) × marża − zwroty (4%) − prowizje płatności (1,5%) − wszystkie reklamy."
  );
  assert.equal(formulaText({ marginPct: 40, vatPct: 0, feePct: 0, returnPct: 0 }), "Zysk netto = przychód × marża − wszystkie reklamy.");
  assert.equal(methodNotes(S).length, 5);
});

test("coverage sentence for each situation", () => {
  const c = { detailDays: 30, totalDays: 30, productCount: 11, matchedCount: 8, productRevenue: 100_000, matchedRevenue: 72_000 };
  assert.equal(coverageText(c, 45, true), "Marże z pliku: 8 z 11 produktów (72% sprzedaży). Pozostałe: marża domyślna 45%.");
  assert.equal(
    coverageText({ ...c, detailDays: 20 }, 45, true),
    "Marże z pliku: 8 z 11 produktów (72% sprzedaży). Pozostałe i dni bez podziału na produkty: marża domyślna 45%."
  );
  assert.equal(coverageText({ ...c, matchedCount: 11 }, 45, true), "Marże z pliku dla wszystkich 11 produktów.");
  assert.match(coverageText({ ...c, matchedCount: 0 }, 45, true), /^Żaden z 11 produktów/);
  assert.match(coverageText(c, 45, false), /^Sklep przesyła sprzedaż 11 produktów - wgraj plik/);
  assert.equal(coverageText(null, 45, false), "Cała sprzedaż z marżą domyślną 45%.");
  assert.match(coverageText({ ...c, detailDays: 0, productCount: 0 }, 45.5, true), /bez podziału na produkty.*45,5%/);
});

// ------------------------------------------------------------ a year ago

const yaRow = (
  date: string,
  revenue: number | null,
  ads: number,
  ly: { date: string; revenue: number | null; ads: number; hasData?: boolean },
  partial = false
) => ({
  date,
  revenue,
  partial,
  spend: { total: ads, hasData: ads > 0 },
  ly: { date: ly.date, revenue: ly.revenue, spend: { total: ly.ads, hasData: ly.hasData ?? ly.ads > 0 } },
});

test("a year ago: the same days, today's rates on both sides, today and one-sided days left out", () => {
  const s = { marginPct: 50, vatPct: 0, feePct: 0, returnPct: 0 };
  const rows = [
    yaRow("2026-12-01", 100_000, 10_000, { date: "2025-12-01", revenue: 80_000, ads: 10_000 }),
    yaRow("2026-12-02", 100_000, 10_000, { date: "2025-12-02", revenue: 60_000, ads: 0, hasData: true }),
    // No sales last year that day: out of both sides.
    yaRow("2026-12-03", 500_000, 10_000, { date: "2025-12-03", revenue: null, ads: 10_000 }),
    // Today: out.
    yaRow("2026-12-04", 900_000, 0, { date: "2025-12-04", revenue: 900_000, ads: 0 }, true),
  ];
  // The file's margin for last year's day applies there too.
  const mixes = { "2025-12-02": { ruledRevenue: 60_000, ruledProfit: 6_000 } };
  const r = netProfitYearAgo(rows, mixes, s);
  assert.ok(r && r.status === "ok");
  assert.equal(r.basis, "matched");
  assert.equal(r.days, 2);
  assert.equal(r.cur.net, 50_000 - 10_000 + 50_000 - 10_000);
  assert.equal(r.ly.net, 40_000 - 10_000 + 6_000);
  assert.equal(r.diff, 80_000 - 36_000);
  assert.ok(Math.abs((r.pct ?? 0) - 44_000 / 36_000) < 1e-12);
  assert.equal(r.lyFrom, "2025-12-01");
  assert.equal(r.lyTo, "2025-12-02");
});

test("a year ago: full basis, no percent on a loss, and the honest gaps", () => {
  const s = { marginPct: 10, vatPct: 0, feePct: 0, returnPct: 0 };
  const full = netProfitYearAgo(
    [yaRow("2026-12-01", 100_000, 5_000, { date: "2025-12-01", revenue: 100_000, ads: 50_000 })],
    {},
    s
  );
  assert.ok(full && full.status === "ok");
  assert.equal(full.basis, "full");
  assert.equal(full.ly.net, -40_000);
  assert.equal(full.pct, null);
  // No sales last year at all.
  assert.deepEqual(netProfitYearAgo([yaRow("2026-12-01", 100, 5, { date: "2025-12-01", revenue: null, ads: 5 })], {}, s), {
    status: "no-sales",
  });
  // Sales last year but no ad data: last year's "net" would skip the ads.
  assert.deepEqual(netProfitYearAgo([yaRow("2026-12-01", 100, 5, { date: "2025-12-01", revenue: 100, ads: 0 })], {}, s), {
    status: "no-ads",
    days: 1,
  });
  // Not set up.
  assert.equal(netProfitYearAgo([], {}, { ...s, marginPct: null }), null);
});

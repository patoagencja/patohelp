import assert from "node:assert/strict";
import { test } from "node:test";

import {
  campaignNotes,
  campaignProfits,
  campaignWindow,
  daySpans,
  DEFAULT_ROW_NAME,
  defaultRowNote,
  inSpans,
  plnSigned,
  productProfitTable,
  roundedShares,
  sumCampaignClaims,
  weeklyNetLine,
  type CampaignClaim,
  type CampaignClaimRow,
} from "./breakdown.ts";
import { buildMarginIndex, productMix } from "./margins.ts";

const R = { marginPct: 30, vatPct: 23, feePct: 1.5, returnPct: 5 };
const R0 = { marginPct: 40, vatPct: 0, feePct: 0, returnPct: 0 };

const totals = (net: number, days = 7) => ({
  days,
  revenue: 0,
  vat: 0,
  productCost: 0,
  returns: 0,
  fees: 0,
  ads: 0,
  net,
  ruledRevenue: 0,
});

// ------------------------------------------------------------- helpers

test("shares round to whole percents that add up to 100", () => {
  assert.deepEqual(roundedShares([1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(roundedShares([0, 0]), [0, 0]);
  const s = roundedShares([123, 456, 789, 5]);
  assert.equal(s.reduce((a, b) => a + b, 0), 100);
});

test("money: whole złoty, a real minus sign, non-breaking spaces", () => {
  assert.equal(plnSigned(1_240_000), "12\u00a0400\u00a0zł");
  assert.equal(plnSigned(-120_000), "−1\u00a0200\u00a0zł");
  assert.equal(plnSigned(0), "0\u00a0zł");
});

test("day spans: consecutive days fold, gaps split, order and repeats don't matter", () => {
  assert.deepEqual(daySpans(["2026-12-03", "2026-12-01", "2026-12-02", "2026-12-02", "2026-12-05"]), [
    ["2026-12-01", "2026-12-03"],
    ["2026-12-05", "2026-12-05"],
  ]);
  // Across a month end.
  assert.deepEqual(daySpans(["2026-11-30", "2026-12-01"]), [["2026-11-30", "2026-12-01"]]);
  const spans = daySpans(["2026-12-01", "2026-12-02", "2026-12-05"]);
  assert.ok(inSpans("2026-12-02", spans));
  assert.ok(!inSpans("2026-12-04", spans));
  assert.ok(inSpans("2026-12-05", spans));
});

// ------------------------------------------------------------- products

const RULES = [
  { product: "Telewizor 55", marginPct: 12 },
  { product: "Słuchawki", marginPct: 40 },
  { product: "Kabel", marginPct: 60 },
  { sku: "LAP-1", marginPct: 20 },
];

test("product mix: file products by profit, the rest grouped, days without a split kept apart", () => {
  const index = buildMarginIndex(RULES);
  const rows = [
    { date: "2026-12-01", product: "Telewizor 55", revenue: 1_000_000 },
    { date: "2026-12-02", product: "telewizor  55 ", revenue: 230_000 },
    { date: "2026-12-01", product: "Słuchawki", revenue: 400_000 },
    { date: "2026-12-01", product: "Kabel", revenue: 50_000 },
    { date: "2026-12-01", product: "LAP-1", revenue: 300_000 },
    { date: "2026-12-01", product: "Uchwyt", revenue: 80_000 },
    { date: "2026-12-01", product: "Pokrowiec", revenue: 20_000 },
    { date: "2026-12-03", product: "", revenue: 500_000 },
  ];
  const mix = productMix(rows, index, 2);
  // Słuchawki 400k x 40% = 160k beats Telewizor 1 230k x 12% = 147.6k.
  assert.deepEqual(
    mix.top.map((p) => [p.name, p.revenue, p.marginPct, p.via]),
    [
      ["Słuchawki", 400_000, 40, "product"],
      ["Telewizor 55", 1_230_000, 12, "product"],
    ]
  );
  assert.deepEqual(mix.moreRuled, { count: 2, revenue: 350_000, profit: 50_000 * 0.6 + 300_000 * 0.2 });
  assert.deepEqual(mix.unmatched, { count: 2, revenue: 100_000 });
  assert.equal(mix.unsplit, 500_000);
});

test("product table: VAT off, margins as used, the default row last, shares add up to 100", () => {
  const index = buildMarginIndex(RULES);
  const rows = [
    { date: "2026-12-01", product: "Telewizor 55", revenue: 1_230_000 },
    { date: "2026-12-01", product: "Słuchawki", revenue: 615_000 },
    { date: "2026-12-01", product: "Uchwyt", revenue: 123_000 },
    { date: "2026-12-02", product: "", revenue: 246_000 },
  ];
  const t = productProfitTable(productMix(rows, index, 8), R);
  assert.ok(t);
  assert.deepEqual(
    t.rows.map((r) => [r.kind, r.name, r.revenue, r.marginPct, r.profit]),
    [
      ["product", "Słuchawki", 615_000, 40, 200_000], // 615k / 1.23 = 500k x 40%
      ["product", "Telewizor 55", 1_230_000, 12, 120_000], // 1m x 12%
      ["default", DEFAULT_ROW_NAME, 369_000, 30, 90_000], // (123k + 246k) / 1.23 x 30%
    ]
  );
  assert.equal(t.rows.reduce((a, r) => a + r.sharePct, 0), 100);
  assert.equal(t.total.profit, 410_000);
  assert.equal(t.total.revenue, 2_214_000);
  assert.ok(Math.abs((t.total.marginPct ?? 0) - (410_000 / 1_800_000) * 100) < 1e-9);
  assert.equal(defaultRowNote(t), "1 produkt bez marży w pliku i dni bez podziału na produkty");
});

test("product table: the card's goods profit and the table's total agree (same days, same mix)", () => {
  const index = buildMarginIndex(RULES);
  const rows = [
    { date: "2026-12-01", product: "Telewizor 55", revenue: 1_000_000 },
    { date: "2026-12-01", product: "Pokrowiec", revenue: 200_000 },
  ];
  const t = productProfitTable(productMix(rows, index), R0);
  assert.ok(t);
  // No VAT: 1m x 12% + 200k x 40% (default).
  assert.equal(t.total.profit, 120_000 + 80_000);
});

test("product table: nothing to show without a product split or without any product the file prices", () => {
  const index = buildMarginIndex(RULES);
  assert.equal(productProfitTable(null, R), null);
  const onlyUnknown = productMix([{ date: "2026-12-01", product: "Uchwyt", revenue: 1000 }], index);
  assert.equal(productProfitTable(onlyUnknown, R), null);
  const noFile = productMix([{ date: "2026-12-01", product: "Telewizor 55", revenue: 1000 }], buildMarginIndex([]));
  assert.equal(productProfitTable(noFile, R), null);
});

test("default row note: plural forms", () => {
  assert.equal(defaultRowNote({ unmatchedCount: 3, unsplitRevenue: 0 }), "3 produkty bez marży w pliku");
  assert.equal(defaultRowNote({ unmatchedCount: 12, unsplitRevenue: 0 }), "12 produktów bez marży w pliku");
  assert.equal(defaultRowNote({ unmatchedCount: 0, unsplitRevenue: 10 }), "dni bez podziału na produkty");
});

// ------------------------------------------------------------ campaigns

const row = (over: Partial<CampaignClaimRow>): CampaignClaimRow => ({
  provider: "meta_ads",
  campaignId: "m1",
  campaignName: "Meta 1",
  date: "2026-12-01",
  spend: 0,
  purchases: null,
  purchaseValue: null,
  purchaseSource: null,
  ...over,
});

test("claims per campaign: Meta known by its purchases key, Google only for PURCHASE rows, TikTok never", () => {
  const out = sumCampaignClaims([
    row({ spend: 10_000, purchases: 2, purchaseValue: 300.5 }),
    row({ date: "2026-12-02", campaignName: "Meta 1 - nowa nazwa", spend: "5000", purchases: null, purchaseValue: null }),
    row({ provider: "google_ads", campaignId: "g1", campaignName: "Google 1", spend: 8_000, purchases: 3, purchaseValue: 900, purchaseSource: "purchase" }),
    row({ provider: "google_ads", campaignId: "g1", campaignName: "Google 1", date: "2026-12-02", spend: 2_000, purchases: 9, purchaseValue: 9999, purchaseSource: "all" }),
    row({ provider: "tiktok_ads", campaignId: "t1", campaignName: "TikTok 1", spend: 4_000 }),
    row({ provider: "ga4", campaignId: "x", spend: 999 }),
    // A day without shop sales: left out.
    row({ date: "2026-12-09", spend: 70_000, purchases: 1, purchaseValue: 100 }),
  ], (d) => d !== "2026-12-09");
  const by = Object.fromEntries(out.map((c) => [`${c.platform}:${c.campaignId}`, c]));
  assert.deepEqual(by["meta:m1"], { platform: "meta", campaignId: "m1", name: "Meta 1 - nowa nazwa", spend: 15_000, knownSpend: 10_000, value: 30_050 });
  assert.deepEqual(by["google:g1"], { platform: "google", campaignId: "g1", name: "Google 1", spend: 10_000, knownSpend: 8_000, value: 90_000 });
  assert.deepEqual(by["tiktok:t1"], { platform: "tiktok", campaignId: "t1", name: "TikTok 1", spend: 4_000, knownSpend: 0, value: 0 });
  assert.equal(out.length, 3);
});

const claim = (over: Partial<CampaignClaim>): CampaignClaim => ({
  platform: "meta",
  campaignId: "x",
  name: "x",
  spend: 0,
  knownSpend: 0,
  value: 0,
  ...over,
});

test("campaigns: platforms over-claim - the shop's sales split by reported value, never more than the shop sold", () => {
  // Shop sold 10 000 zł; Meta claims 9 000, Google 6 000 (150%).
  const claims = [
    claim({ campaignId: "a", name: "Meta A", spend: 100_000, knownSpend: 100_000, value: 600_000 }),
    claim({ campaignId: "b", name: "Meta B", spend: 150_000, knownSpend: 150_000, value: 300_000 }),
    claim({ platform: "google", campaignId: "c", name: "Google C", spend: 50_000, knownSpend: 50_000, value: 600_000 }),
  ];
  const r = campaignProfits({ shop: true, claims, revenue: 1_000_000, rates: R0, blendedMarginPct: 40 });
  assert.ok(r && r.status === "ok");
  const v = r.view;
  assert.equal(v.capped, false);
  assert.equal(v.revenue, 1_000_000);
  const by = Object.fromEntries(v.campaigns.map((c) => [c.name, c]));
  assert.equal(by["Meta A"].revenue, 400_000);
  assert.equal(by["Meta B"].revenue, 200_000);
  assert.equal(by["Google C"].revenue, 400_000);
  // 400k x 40% - 100k spend; 200k x 40% - 150k; 400k x 40% - 50k.
  assert.equal(by["Meta A"].net, 60_000);
  assert.equal(by["Meta B"].net, -70_000);
  assert.equal(by["Google C"].net, 110_000);
  assert.deepEqual(v.earners.map((c) => c.name), ["Google C", "Meta A"]);
  assert.deepEqual(v.losers.map((c) => c.name), ["Meta B"]);
  assert.deepEqual(v.byValue, ["meta", "google"]);
  assert.deepEqual(v.bySpend, []);
});

test("campaigns: platforms under-claim - each campaign gets exactly its claim, the rest stays organic", () => {
  const claims = [
    claim({ campaignId: "a", name: "A", spend: 100_000, knownSpend: 100_000, value: 200_000 }),
    claim({ campaignId: "b", name: "B", spend: 100_000, knownSpend: 100_000, value: 50_000 }),
  ];
  const r = campaignProfits({ shop: true, claims, revenue: 1_000_000, rates: R0, blendedMarginPct: 50 });
  assert.ok(r && r.status === "ok");
  assert.equal(r.view.capped, true);
  assert.deepEqual(r.view.campaigns.map((c) => [c.name, c.revenue, c.net]), [
    ["A", 200_000, 0],
    ["B", 50_000, -75_000],
  ]);
  // A within a złoty of zero: neither list.
  assert.equal(r.view.earners.length, 0);
  assert.equal(r.view.rest, 1);
});

test("campaigns: TikTok reports no value - its share of sales follows its share of spend, at the same return per złoty", () => {
  // Over-claiming case: TikTok has 20% of the spend -> 20% of the sales.
  const over = campaignProfits({
    shop: true,
    claims: [
      claim({ campaignId: "a", name: "A", spend: 400_000, knownSpend: 400_000, value: 2_000_000 }),
      claim({ platform: "tiktok", campaignId: "t", name: "T", spend: 100_000 }),
    ],
    revenue: 1_000_000,
    rates: R0,
    blendedMarginPct: 40,
  });
  assert.ok(over && over.status === "ok");
  const o = Object.fromEntries(over.view.campaigns.map((c) => [c.name, c]));
  assert.equal(o.T.revenue, 200_000);
  assert.equal(o.T.basis, "spend");
  assert.equal(o.A.revenue, 800_000);
  assert.deepEqual(over.view.bySpend, ["tiktok"]);
  // Under-claiming: Meta claims 2 zł per 1 zł of spend, so TikTok gets 2 zł per złoty too.
  const under = campaignProfits({
    shop: true,
    claims: [
      claim({ campaignId: "a", name: "A", spend: 100_000, knownSpend: 100_000, value: 200_000 }),
      claim({ platform: "tiktok", campaignId: "t", name: "T", spend: 50_000 }),
    ],
    revenue: 3_000_000,
    rates: R0,
    blendedMarginPct: 40,
  });
  assert.ok(under && under.status === "ok");
  const u = Object.fromEntries(under.view.campaigns.map((c) => [c.name, c]));
  assert.equal(u.A.revenue, 200_000);
  assert.equal(u.T.revenue, 100_000);
});

test("campaigns: VAT, returns and fees come off each campaign's sales like off the shop's", () => {
  const r = campaignProfits({
    shop: true,
    claims: [claim({ campaignId: "a", name: "A", spend: 10_000, knownSpend: 10_000, value: 1_000_000 })],
    revenue: 123_000,
    rates: { marginPct: 30, vatPct: 23, feePct: 2, returnPct: 10 },
    blendedMarginPct: 50,
  });
  assert.ok(r && r.status === "ok");
  const c = r.view.campaigns[0];
  // 123 000 / 1.23 = 100 000 net x 50% = 50 000; returns 10% = 5 000; fees 2% of 123 000 = 2 460.
  assert.equal(c.productProfit, 50_000);
  assert.equal(c.returns, 5_000);
  assert.equal(c.fees, 2_460);
  assert.equal(c.net, 50_000 - 5_000 - 2_460 - 10_000);
});

test("campaigns: patchy or missing purchase value falls back - and with no value anywhere there is no split", () => {
  // Meta's purchase numbers cover only half its spend: by spend share.
  const patchy = campaignProfits({
    shop: true,
    claims: [
      claim({ campaignId: "a", name: "A", spend: 100_000, knownSpend: 50_000, value: 500_000 }),
      claim({ platform: "google", campaignId: "g", name: "G", spend: 100_000, knownSpend: 100_000, value: 300_000 }),
    ],
    revenue: 1_000_000,
    rates: R0,
    blendedMarginPct: 40,
  });
  assert.ok(patchy && patchy.status === "ok");
  assert.deepEqual(patchy.view.byValue, ["google"]);
  assert.deepEqual(patchy.view.bySpend, ["meta"]);
  const noValue = campaignProfits({
    shop: true,
    claims: [claim({ platform: "tiktok", campaignId: "t", spend: 10_000 }), claim({ campaignId: "m", spend: 5_000, knownSpend: 5_000, value: 0 })],
    revenue: 100_000,
    rates: R0,
    blendedMarginPct: 40,
  });
  assert.deepEqual(noValue, { status: "no-value" });
  assert.deepEqual(campaignProfits({ shop: true, claims: [], revenue: 100_000, rates: R0, blendedMarginPct: 40 }), { status: "no-campaigns" });
});

test("campaigns: lists cap at five each, the biggest loss first", () => {
  const claims = Array.from({ length: 14 }, (_, i) =>
    claim({ campaignId: `c${i}`, name: `C${i}`, spend: 100_000, knownSpend: 100_000, value: i * 40_000 })
  );
  const r = campaignProfits({ shop: true, claims, revenue: 10_000_000, rates: R0, blendedMarginPct: 50 });
  assert.ok(r && r.status === "ok");
  assert.equal(r.view.earners.length, 5);
  assert.equal(r.view.losers.length, 5);
  assert.equal(r.view.losers[0].name, "C0");
  assert.equal(r.view.earners[0].name, "C13");
  assert.equal(r.view.rest, 14 - 10);
});

test("campaign window: from 7 days with sales, up to about 4 months", () => {
  assert.equal(campaignWindow(6, 6), "short");
  assert.equal(campaignWindow(7, 31), "ok");
  assert.equal(campaignWindow(120, 125), "long");
});

test("campaign notes name the platforms and the cap in plain words", () => {
  const notes = campaignNotes({ byValue: ["meta", "google"], bySpend: ["tiktok"], capped: true, marginPct: 27.5 }, R);
  assert.match(notes[0], /Meta i Google przypisują każdej kampanii/);
  assert.match(notes[1], /^TikTok nie podaje wartości zakupów/);
  assert.match(notes[2], /tyle, ile podaje jej platforma/);
  assert.match(notes[3], /bez VAT × marża 27,5% \(średnia z okresu\), zwroty i prowizje płatności − wydatki kampanii/);
});

// ------------------------------------------------------- engagement clients

test("engagement clients: no campaign profit and no e-mail line, whatever numbers come in", () => {
  const claims = [claim({ campaignId: "a", spend: 100_000, knownSpend: 100_000, value: 500_000 })];
  assert.equal(campaignProfits({ shop: false, claims, revenue: 1_000_000, rates: R0, blendedMarginPct: 40 }), null);
  assert.equal(weeklyNetLine({ shop: false, cur: totals(500_000), prev: totals(400_000) }), null);
});

// ---------------------------------------------------------- weekly e-mail

test("weekly line: the change on a positive base, money otherwise, nothing without sales", () => {
  const up = weeklyNetLine({ shop: true, cur: totals(1_080_000), prev: totals(1_000_000) });
  assert.deepEqual(up, {
    value: "10\u00a0800\u00a0zł",
    negative: false,
    change: { text: "o 8% więcej niż tydzień wcześniej", tone: "good" },
    previous: "10\u00a0000\u00a0zł",
    note: null,
  });
  assert.equal(weeklyNetLine({ shop: true, cur: totals(1_010_000), prev: totals(1_000_000) })?.change?.tone, "flat");
  assert.equal(weeklyNetLine({ shop: true, cur: totals(500_000), prev: totals(1_000_000) })?.change?.text, "o 50% mniej niż tydzień wcześniej");
  const fromLoss = weeklyNetLine({ shop: true, cur: totals(100_000), prev: totals(-50_000) });
  assert.deepEqual(fromLoss?.change, { text: "lepiej niż tydzień wcześniej", tone: "good" });
  assert.equal(fromLoss?.previous, "−500\u00a0zł");
  const loss = weeklyNetLine({ shop: true, cur: totals(-120_000), prev: null });
  assert.equal(loss?.value, "−1\u00a0200\u00a0zł");
  assert.equal(loss?.negative, true);
  assert.equal(loss?.change, null);
  assert.equal(weeklyNetLine({ shop: true, cur: totals(0, 0), prev: totals(10) }), null);
  assert.equal(weeklyNetLine({ shop: true, cur: null, prev: null }), null);
});

test("weekly line: weeks with sales on a different number of days aren't compared", () => {
  const l = weeklyNetLine({ shop: true, cur: totals(500_000, 5), prev: totals(400_000, 7) });
  assert.equal(l?.change, null);
  assert.equal(l?.previous, null);
  assert.equal(l?.note, "z 5 dni, za które sklep przesłał sprzedaż");
});

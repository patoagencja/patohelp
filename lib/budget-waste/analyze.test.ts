import assert from "node:assert/strict";
import { test } from "node:test";

import {
  adsetCandidates,
  adsetUnits,
  analyzeBudgetWaste,
  campaignUnits,
  formatPrice,
  formatZl,
  isBrandCampaign,
  isNonClickObjective,
  roundDailyAmount,
  WASTE_THRESHOLDS,
  type AdsetTotals,
  type CampaignLike,
  type WasteInput,
  type WasteResult,
  type WasteUnit,
} from "./analyze.ts";

// Fictional campaigns only (the repo is public).
function unit(id: string, over: Partial<WasteUnit> = {}): WasteUnit {
  const name = over.name ?? id;
  return {
    id,
    level: "campaign",
    channel: "meta_ads",
    name,
    campaignId: id,
    campaignName: name,
    spend: 0,
    impressions: 0,
    clicks: 0,
    conversions: 0,
    active: true,
    canGrow: true,
    dailySpend: 0,
    ...over,
  };
}

const totalOf = (units: WasteUnit[]) => units.reduce((s, u) => s + u.spend, 0);

function run(kind: WasteInput["kind"], campaigns: WasteUnit[], over: Partial<WasteInput> = {}): WasteResult {
  return analyzeBudgetWaste({
    kind,
    totalSpend: totalOf(campaigns),
    campaigns,
    adsets: [],
    current: true,
    ...over,
  });
}

/** Everything a client reads off the result, as one string. */
const allText = (r: WasteResult) =>
  [r.summary, ...r.entries.flatMap((e) => [e.fact, e.action, e.move?.text ?? ""])].join(" ");

/** Engagement clients never read about sales, revenue or conversions. */
const SHOP_WORDS = /konwersj|roas|zwrot|przych|sprzeda|zamówie|kupuj/i;

// --- engagement: one pricey Meta campaign next to two good ones ------------
// Kuchnie: 3,00 zł a click; the rest: 7 000 zł / 6 500 clicks = 1,08 zł.
const kuchnie = unit("kuchnie", {
  name: "Ruch | Kuchnie Fikcyjne",
  spend: 300_000,
  clicks: 1_000,
  impressions: 100_000,
  dailySpend: 10_000,
});
const salony = unit("salony", {
  name: "Ruch | Salony Przykład",
  spend: 400_000,
  clicks: 4_000,
  impressions: 200_000,
  dailySpend: 13_000,
});
const remarketing = unit("remarketing", {
  name: "Remarketing | Odwiedzający",
  spend: 300_000,
  clicks: 2_500,
  impressions: 150_000,
  dailySpend: 9_000,
});

test("engagement: a campaign with a clearly pricier click is listed with plain words", () => {
  const r = run("engagement", [kuchnie, salony, remarketing]);
  assert.equal(r.status, "found");
  assert.equal(r.metric, "cpc");
  assert.equal(r.entries.length, 1);
  const [e] = r.entries;
  assert.equal(e.name, "Ruch | Kuchnie Fikcyjne");
  assert.equal(e.metric, "cpc");
  assert.equal(e.cost, 300);
  assert.equal(Math.round(e.baseline), 108);
  assert.equal(e.share, 0.3);
  assert.match(e.fact, /^Kliknięcie kosztuje tu 3,00\u00a0zł, a w pozostałych kampaniach Meta średnio 1,08\u00a0zł \(2,7× więcej\)\.$/);
  // Its click rate (1%) is about half the rest's (1,86%): the creative is the lead.
  assert.match(e.action, /Reklamy słabo przyciągają uwagę/);
  assert.match(e.action, /zawęź grupę odbiorców/);
  assert.match(r.summary, /^3\u00a0000\u00a0zł wydanych przy wyraźnie droższym kliknięciu niż średnio\./);
  assert.doesNotMatch(allText(r), SHOP_WORDS);
});

test("engagement: a pricey click with a fine click rate points at the audience, not the creative", () => {
  const pricey = { ...kuchnie, impressions: 75_000 }; // CTR 1,33% (0,72 of the rest's), CPM 40 zł
  const r = run("engagement", [pricey, salony, remarketing]);
  assert.equal(r.entries.length, 1);
  assert.match(r.entries[0].action, /^Klikalność jest w porządku, więc drogie są same wyświetlenia/);
});

test("engagement: reallocation goes to the cheapest healthy campaign of the same platform, rounded down", () => {
  const r = run("engagement", [kuchnie, salony, remarketing]);
  const move = r.entries[0].move;
  assert.ok(move);
  // min(25% of 100 zł, 30% of 130 zł) = 25 zł; Salony 1,00 zł <= 0,8 × 1,33 zł.
  assert.equal(move.toId, "salony");
  assert.equal(move.dailyAmount, 2_500);
  assert.equal(
    move.text,
    "Przenieś ok. 25\u00a0zł dziennie z kampanii „Ruch | Kuchnie Fikcyjne” do „Ruch | Salony Przykład” - tam kliknięcie kosztuje średnio 1,00\u00a0zł."
  );
  assert.ok(Math.abs(move.toIncrease - 2_500 / 13_000) < 1e-9);
});

test("engagement: thresholds - small share, small spend and a mild gap are not listed", () => {
  // Under 5% of the budget: same price gap, but not a meaningful share.
  const bigRest = [
    unit("a", { spend: 4_000_000, clicks: 40_000, impressions: 2_000_000 }),
    unit("b", { spend: 2_000_000, clicks: 20_000, impressions: 1_000_000 }),
  ];
  const smallPricey = unit("small", { spend: 300_000, clicks: 1_000, impressions: 100_000 });
  const r1 = run("engagement", [smallPricey, ...bigRest]);
  assert.ok(300_000 / totalOf([smallPricey, ...bigRest]) < WASTE_THRESHOLDS.minShare);
  assert.equal(r1.entries.length, 0);
  assert.equal(r1.status, "clean");

  // 1,4× the rest's cost per click: worse, but not "clearly".
  const mild = unit("mild", { spend: 300_000, clicks: 2_000, impressions: 100_000 });
  const rest = unit("rest", { spend: 700_000, clicks: 6_500, impressions: 350_000 });
  const r2 = run("engagement", [mild, rest]);
  assert.equal(r2.entries.length, 0);
  assert.equal(r2.status, "clean");

  // Under 200 zł in the period: never judged, even at 30% of a tiny budget.
  const tinyA = unit("tinyA", { spend: 15_000, clicks: 50, impressions: 5_000 });
  const tinyB = unit("tinyB", { spend: 35_000, clicks: 700, impressions: 20_000 });
  const r3 = run("engagement", [tinyA, tinyB]);
  assert.equal(r3.status, "insufficient");
});

test("engagement: thin data - too few clicks bought or too few in the comparison - says nothing", () => {
  // At the rest's 3 zł a click the money would have bought ~83 clicks (< 100).
  const a = unit("a", { spend: 25_000, clicks: 10, impressions: 2_000 });
  const b = unit("b", { spend: 300_000, clicks: 1_000, impressions: 30_000 });
  const r1 = run("engagement", [a, b]);
  assert.equal(r1.status, "insufficient");

  // The comparison group has only 150 clicks (< 200).
  const c = unit("c", { spend: 300_000, clicks: 100, impressions: 60_000 });
  const d = unit("d", { spend: 30_000, clicks: 150, impressions: 9_000 });
  const r2 = run("engagement", [c, d]);
  assert.equal(r2.status, "insufficient");
});

test("engagement: a campaign that already stopped is not listed", () => {
  const r = run("engagement", [{ ...kuchnie, active: false }, salony, remarketing]);
  assert.equal(r.entries.length, 0);
});

test("engagement: reach and video campaigns stay out of the judgement and the averages", () => {
  assert.ok(isNonClickObjective("DRE | Zasięg | Wiosna"));
  assert.ok(isNonClickObjective("YT | Spot 15s"));
  assert.ok(isNonClickObjective("Video views - salony"));
  assert.ok(!isNonClickObjective("Bytom | Ruch"));
  assert.ok(!isNonClickObjective("Ruch | Drzwi wewnętrzne"));

  const reach = unit("reach", {
    name: "Zasięg | Marka",
    spend: 600_000,
    clicks: 300,
    impressions: 1_000_000,
    dailySpend: 20_000,
  });
  const r = run("engagement", [reach, salony, remarketing]);
  // Not listed itself...
  assert.ok(r.entries.every((e) => e.name !== "Zasięg | Marka"));
  // ...and its 20 zł clicks don't inflate the average the others meet.
  const withKuchnie = run("engagement", [reach, kuchnie, salony, remarketing]);
  assert.equal(Math.round(withKuchnie.entries[0].baseline), 108);
});

test("engagement: cheap impressions with few clicks (bought for reach) are not called waste", () => {
  // CPM 12 zł vs the rest's 20 zł (< 75%): a reach buy, whatever its name.
  const cheapReach = unit("cheap", { name: "Kampania jesień", spend: 300_000, clicks: 900, impressions: 250_000 });
  const r = run("engagement", [cheapReach, salony, remarketing]);
  assert.equal(r.entries.length, 0);
});

test("engagement: much pricier impressions (search next to display) are another kind of inventory", () => {
  // CPM 100 zł vs the rest's 20 zł: a search click costs more by nature.
  const search = unit("search", { name: "Kampania kategorie", spend: 300_000, clicks: 1_000, impressions: 30_000 });
  const r = run("engagement", [search, salony, remarketing]);
  assert.equal(r.entries.length, 0);
});

test("reallocation never feeds a brand campaign", () => {
  const r = run("engagement", [kuchnie, { ...salony, name: "Search | Marka" }, { ...remarketing, canGrow: false }]);
  assert.equal(r.entries[0].move, null);
  assert.ok(!isBrandCampaign("Brand lift | Jesień")); // a lift study, not a brand campaign
  assert.ok(isBrandCampaign("Brand | Search"));
  assert.ok(!isBrandCampaign("Markizy | Lato"));
});

test("shop: brand search's cheap conversions are not the yardstick for everything else", () => {
  // Without the exclusion PMax (29 zł) would look 2,3× worse than brand search (12 zł).
  const pmax = unit("pmax", { channel: "google_ads", name: "PMax | Cały katalog", spend: 1_500_000, clicks: 30_000, impressions: 900_000, conversions: 520 });
  const brand = unit("brand", { channel: "google_ads", name: "Search | Marka", spend: 260_000, clicks: 9_000, impressions: 60_000, conversions: 210 });
  const r = run("ecommerce", [pmax, brand]);
  assert.equal(r.entries.length, 0);
  assert.equal(r.status, "insufficient");
});

test("engagement: platforms are never compared with each other", () => {
  // Google search clicks cost 3 zł, Meta's ~1 zł: each platform is fine on its own.
  const g1 = unit("g1", { channel: "google_ads", spend: 300_000, clicks: 1_000, impressions: 20_000 });
  const g2 = unit("g2", { channel: "google_ads", spend: 300_000, clicks: 1_050, impressions: 21_000 });
  const r = run("engagement", [g1, g2, salony, remarketing]);
  assert.equal(r.entries.length, 0);
  assert.equal(r.status, "clean");
});

test("reallocation stays within the platform", () => {
  // The only cheap campaign is on Google: Meta's Kuchnie gets no target.
  const cheapGoogle = unit("g", {
    channel: "google_ads",
    spend: 400_000,
    clicks: 8_000,
    impressions: 100_000,
    dailySpend: 15_000,
  });
  const average = { ...remarketing, canGrow: false };
  const r = run("engagement", [kuchnie, average, { ...salony, canGrow: false }, cheapGoogle]);
  const e = r.entries.find((x) => x.name === kuchnie.name);
  assert.ok(e);
  assert.equal(e.move, null);
});

test("reallocation: not for a past period, a thin target or a tiny amount", () => {
  assert.equal(run("engagement", [kuchnie, salony, remarketing], { current: false }).entries[0].move, null);

  // Salony on 150 clicks only (< 200): not proven enough to take money.
  const thin = { ...salony, spend: 15_000, clicks: 150, impressions: 7_500 };
  const r2 = run("engagement", [kuchnie, thin, { ...remarketing, canGrow: false }]);
  assert.equal(r2.entries.find((e) => e.name === kuchnie.name)?.move ?? null, null);

  // 25% of 30 zł a day = 7,50 zł: under the 10 zł floor.
  const r3 = run("engagement", [{ ...kuchnie, dailySpend: 3_000 }, salony, remarketing]);
  assert.equal(r3.entries[0].move, null);
});

test("reallocation: one target never takes more than 30% extra in total", () => {
  const kuchnie2 = unit("kuchnie2", {
    name: "Ruch | Łazienki Fikcyjne",
    spend: 300_000,
    clicks: 1_000,
    impressions: 100_000,
    dailySpend: 10_000,
  });
  // Salony is the only target: 30% of 130 zł = 39 zł of room, 25 zł goes to the first.
  const r = run("engagement", [kuchnie, kuchnie2, salony, { ...remarketing, canGrow: false }]);
  assert.equal(r.entries.length, 2);
  const moves = r.entries.map((e) => e.move?.dailyAmount ?? 0).sort((a, b) => b - a);
  assert.deepEqual(moves, [2_500, 1_000]);
});

// --- shops: cost per conversion ---------------------------------------------

test("shop: a campaign with a clearly pricier conversion is listed, with the sale-side advice", () => {
  // Rest: 6 000 zł / 150 conversions = 40 zł. Promo: 3 000 zł / 30 = 100 zł.
  const promo = unit("promo", { name: "Sprzedaż | Promo Zima", spend: 300_000, clicks: 3_000, impressions: 150_000, conversions: 30, dailySpend: 10_000 });
  const best = unit("best", { name: "Sprzedaż | Bestsellery", spend: 400_000, clicks: 3_000, impressions: 150_000, conversions: 120, dailySpend: 14_000 });
  const other = unit("other", { name: "Remarketing | Koszyk", spend: 200_000, clicks: 1_500, impressions: 80_000, conversions: 30, dailySpend: 7_000 });
  const r = run("ecommerce", [promo, best, other]);
  assert.equal(r.status, "found");
  assert.equal(r.metric, "cpa");
  const [e] = r.entries;
  assert.equal(e.name, "Sprzedaż | Promo Zima");
  assert.equal(e.metric, "cpa");
  assert.match(e.fact, /^Jedna konwersja kosztuje tu 100\u00a0zł, a w pozostałych kampaniach Meta średnio 40\u00a0zł \(2,5× więcej\)\.$/);
  // Click rate is the same as the rest's, conversions per click are much lower.
  assert.match(e.action, /^Ludzie klikają, ale rzadko kupują/);
  assert.match(r.summary, /droższej konwersji/);
  // Best: 33 zł <= 0,8 × (9 000 zł / 180 = 50 zł); min(25 zł, 42 zł) = 25 zł.
  assert.equal(e.move?.toId, "best");
  assert.equal(e.move?.dailyAmount, 2_500);
  assert.match(e.move?.text ?? "", /tam konwersja kosztuje średnio 33\u00a0zł\.$/);
});

test("shop: thin conversion counts are not judged (noise check)", () => {
  // Expected 12 at the rest's price, got 6: 2× worse, but 6 short < 2 × √12.
  const a = unit("a", { spend: 48_000, clicks: 600, impressions: 30_000, conversions: 6 });
  const b = unit("b", { spend: 200_000, clicks: 2_500, impressions: 120_000, conversions: 50 });
  const r1 = run("ecommerce", [a, b]);
  assert.equal(r1.entries.length, 0);
  assert.equal(r1.status, "clean");

  // Expected ~8 (< 10): too little to judge at all.
  const c = unit("c", { spend: 32_000, clicks: 400, impressions: 20_000, conversions: 1 });
  const r2 = run("ecommerce", [c, b]);
  assert.equal(r2.status, "insufficient");

  // The comparison group has 15 conversions (< 20).
  const d = unit("d", { spend: 300_000, clicks: 3_000, impressions: 150_000, conversions: 5 });
  const e = unit("e", { spend: 60_000, clicks: 800, impressions: 40_000, conversions: 15 });
  assert.equal(run("ecommerce", [d, e]).status, "insufficient");
});

test("shop: spend with no conversion at all, when ~10+ were due, is listed without a price per conversion", () => {
  const none = unit("none", { name: "Sprzedaż | Nowa kolekcja", spend: 60_000, clicks: 900, impressions: 45_000, conversions: 0 });
  const b = unit("b", { spend: 200_000, clicks: 2_500, impressions: 120_000, conversions: 50 });
  const r = run("ecommerce", [none, b]);
  assert.equal(r.entries.length, 1);
  const [e] = r.entries;
  assert.equal(e.cost, null);
  assert.equal(e.ratio, null);
  assert.equal(e.excess, 60_000);
  assert.equal(e.fact, "Wydano tu 600\u00a0zł bez żadnej konwersji, a przy średnim koszcie w pozostałych kampaniach Meta (40\u00a0zł) byłoby ich ok. 15.");
  assert.match(e.action, /^Ludzie klikają, ale nie kupują/);
  assert.match(r.summary, /dałyby ok\. 15 konwersji więcej\.$/);
});

// --- ad sets ----------------------------------------------------------------

test("ad sets: a pricey ad set inside an otherwise fine campaign is listed against its siblings", () => {
  const campaigns = [salony, remarketing, unit("x", { spend: 300_000, clicks: 2_700, impressions: 150_000 })];
  const total = totalOf(campaigns);
  const sets: WasteUnit[] = [
    unit("s1", { level: "adset", name: "Zestaw | Kraków", campaignId: "salony", campaignName: salony.name, spend: 200_000, clicks: 1_000, impressions: 80_000, canGrow: false }),
    unit("s2", { level: "adset", name: "Zestaw | Gdańsk", campaignId: "salony", campaignName: salony.name, spend: 200_000, clicks: 3_000, impressions: 120_000, canGrow: false }),
  ];
  const r = analyzeBudgetWaste({ kind: "engagement", totalSpend: total, campaigns, adsets: sets, current: true });
  assert.equal(r.entries.length, 1);
  const [e] = r.entries;
  assert.equal(e.level, "adset");
  assert.equal(e.comparedWith, "campaign");
  assert.equal(e.campaignName, salony.name);
  assert.match(e.fact, /w pozostałych zestawach tej kampanii średnio 0,67\u00a0zł/);
  assert.match(e.action, /^Wymień w nim reklamy albo go wyłącz - pozostałe zestawy tej kampanii przyprowadzają ruch taniej\.$/);
  // Reallocation is a campaign-level suggestion only.
  assert.equal(e.move, null);

  // Google says "grupy reklam".
  const g = sets.map((s) => ({ ...s, channel: "google_ads" }));
  const gCampaigns = campaigns.map((c) => (c.id === "salony" ? { ...c, channel: "google_ads" } : c));
  const rg = analyzeBudgetWaste({ kind: "engagement", totalSpend: total, campaigns: gCampaigns, adsets: g, current: true });
  assert.match(rg.entries[0].fact, /w pozostałych grupach reklam tej kampanii/);
  assert.match(rg.entries[0].action, /^Przejrzyj słowa kluczowe/);
});

test("ad sets of a campaign that is listed itself are not listed again", () => {
  const sets: WasteUnit[] = [
    unit("k1", { level: "adset", campaignId: "kuchnie", campaignName: kuchnie.name, spend: 200_000, clicks: 400, impressions: 50_000 }),
    unit("k2", { level: "adset", campaignId: "kuchnie", campaignName: kuchnie.name, spend: 100_000, clicks: 600, impressions: 50_000 }),
  ];
  const campaigns = [kuchnie, salony, remarketing];
  const r = analyzeBudgetWaste({ kind: "engagement", totalSpend: totalOf(campaigns), campaigns, adsets: sets, current: true });
  assert.deepEqual(r.entries.map((e) => e.level), ["campaign"]);
});

test("at most five entries, the biggest excess first", () => {
  const good = Array.from({ length: 3 }, (_, i) =>
    unit(`good${i}`, { spend: 400_000, clicks: 4_000, impressions: 200_000 })
  );
  const bad = Array.from({ length: 7 }, (_, i) =>
    unit(`bad${i}`, { spend: 200_000 + i * 10_000, clicks: 500, impressions: 50_000 })
  );
  const r = run("engagement", [...good, ...bad]);
  assert.equal(r.entries.length, WASTE_THRESHOLDS.maxEntries);
  for (let i = 1; i < r.entries.length; i++) assert.ok(r.entries[i - 1].excess >= r.entries[i].excess);
});

// --- adapters and rounding --------------------------------------------------

test("daily amounts round down to steps people type", () => {
  assert.equal(roundDailyAmount(4_730), 4_500); // 47,30 zł -> 45 zł
  assert.equal(roundDailyAmount(999), 500); // 9,99 zł -> 5 zł
  assert.equal(roundDailyAmount(12_870), 12_000); // 128,70 zł -> 120 zł
  assert.equal(roundDailyAmount(73_000), 70_000); // 730 zł -> 700 zł
  assert.equal(roundDailyAmount(249_900), 240_000); // 2 499 zł -> 2 400 zł
  assert.equal(roundDailyAmount(0), 0);
  assert.equal(roundDailyAmount(-500), 0);
});

test("money formats match the panel's", () => {
  assert.equal(formatZl(124_000), "1\u00a0240\u00a0zł");
  assert.equal(formatPrice(245), "2,45\u00a0zł");
  assert.equal(formatPrice(8_437), "84\u00a0zł");
  assert.equal(formatPrice(5), "0,05\u00a0zł");
});

const row = (over: Partial<CampaignLike> & { campaignId: string }): CampaignLike => ({
  provider: "meta_ads",
  name: over.campaignId,
  spendMinorUnits: 0,
  clicks: 0,
  impressions: 0,
  conversions: 0,
  status: "active",
  spark: [0, 0, 0, 0, 0, 0, 0],
  ...over,
});

test("campaign units: daily spend from finished days, active from the last 3 days", () => {
  const live = row({ campaignId: "live", spark: [100, 100, 100, 100, 100, 100, 20] });
  const [today] = campaignUnits([live], { endIsToday: true });
  assert.equal(today.dailySpend, 100); // today's partial 20 left out
  const [past] = campaignUnits([live], { endIsToday: false });
  assert.ok(Math.abs(past.dailySpend - 620 / 7) < 1e-9);

  const stopped = row({ campaignId: "stopped", spark: [100, 100, 100, 100, 0, 0, 0], status: "critical" });
  const [s] = campaignUnits([stopped], { endIsToday: true });
  assert.equal(s.active, false);
  assert.equal(s.canGrow, false);

  const tired = row({ campaignId: "tired", spark: [1, 1, 1, 1, 1, 1, 1], status: "attention" });
  assert.equal(campaignUnits([tired], { endIsToday: false })[0].canGrow, false);
});

test("campaign units: a period shorter than the spark averages only its own days", () => {
  // "Ten miesiąc" on the 3rd: the 7-day spark starts 4 days before the
  // period, and those days are zero-filled (no rows read), not "spent 0".
  const early = row({ campaignId: "early", spark: [0, 0, 0, 0, 300, 300, 40] });
  const [today] = campaignUnits([early], { endIsToday: true, periodDays: 3 });
  assert.equal(today.dailySpend, 300); // the 1st and 2nd; today's partial day left out
  const [past] = campaignUnits([early], { endIsToday: false, periodDays: 3 });
  assert.equal(past.dailySpend, 640 / 3);
  // Only today in the period: no finished day to go by.
  const [first] = campaignUnits([row({ campaignId: "first", spark: [0, 0, 0, 0, 0, 0, 40] })], {
    endIsToday: true,
    periodDays: 1,
  });
  assert.equal(first.dailySpend, 0);
  // A period of a week or more uses the whole spark, as before.
  const [week] = campaignUnits([early], { endIsToday: true, periodDays: 30 });
  assert.equal(week.dailySpend, 100);
});

test("ad set units: only campaigns whose ad sets cover their spend", () => {
  const camp = row({ campaignId: "c1", name: "Kampania Fikcyjna", spendMinorUnits: 100_000 });
  const set = (id: string, spend: number): AdsetTotals => ({
    provider: "meta_ads",
    campaignId: "c1",
    adsetId: id,
    adsetName: `Zestaw ${id}`,
    spend,
    impressions: 1_000,
    clicks: 10,
    conversions: 0,
    recentSpend: spend > 0 ? 1 : 0,
  });
  // 95%: covered.
  const ok = adsetUnits([set("a", 50_000), set("b", 45_000)], [camp]);
  assert.equal(ok.length, 2);
  assert.equal(ok[0].campaignName, "Kampania Fikcyjna");
  assert.equal(ok[0].level, "adset");
  // 80%: the ad set sync doesn't reach back far enough - skipped.
  assert.equal(adsetUnits([set("a", 50_000), set("b", 30_000)], [camp]).length, 0);
  // Another platform's ids never match.
  assert.equal(adsetUnits([{ ...set("a", 100_000), provider: "google_ads" }], [camp]).length, 0);
});

test("ad set candidates: only campaigns big enough to hold a listed ad set", () => {
  const rows = [
    row({ campaignId: "big", spendMinorUnits: 500_000 }),
    row({ campaignId: "small", spendMinorUnits: 20_000 }),
    row({ campaignId: "reach", name: "Zasięg | Jesień", spendMinorUnits: 480_000 }),
  ];
  assert.deepEqual(adsetCandidates(rows, 1_000_000).map((c) => c.campaignId), ["big"]);
  assert.deepEqual(adsetCandidates(rows, 0), []);
});

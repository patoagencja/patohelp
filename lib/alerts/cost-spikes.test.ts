import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  addDaysIso,
  buildCostAlert,
  chooseCostHint,
  costAnnouncedPrefix,
  costSeverity,
  findCostSpike,
  findCostSpikes,
  judgeCostDay,
  supersededByCost,
  COST_WINDOW_DAYS,
  MAX_ALERTS,
  type CampaignSeries,
  type CostDay,
} from "./cost-spikes.ts";

// 2026-11-05 is a Thursday: yesterday = Wednesday 4.11, before it Tuesday 3.11.
const THURSDAY = "2026-11-05";

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

// A healthy campaign (fictional): 200 zł a day, 200 clicks (1,00 zł each),
// 20 000 views (10,00 zł per thousand).
const BASE: CostDay = { spend: 20_000, clicks: 200, impressions: 20_000 };

/** Every full day of the window: `shape(date, ago)`, ago = 1 for yesterday; null = a gap. */
function campaign(
  shape: (date: string, ago: number) => CostDay | null,
  over: Partial<CampaignSeries> = {},
  today = THURSDAY
): CampaignSeries {
  const days: Record<string, CostDay> = {};
  for (let ago = 1; ago <= COST_WINDOW_DAYS; ago++) {
    const date = addDaysIso(today, -ago);
    const d = shape(date, ago);
    if (d) days[date] = d;
  }
  return { campaignId: "23850000000001", name: "Drzwi Lipa | Ruch", provider: "meta_ads", days, ...over };
}

/** The last `n` days replaced by `last`, BASE before. */
const lastDays = (n: number, last: CostDay, base: CostDay = BASE) =>
  campaign((_, ago) => (ago <= n ? last : base));

const SALES_WORDS = /sprzeda|zakup|zamówie|koszyk|przych|roas|konwersj|kupuj/i;

describe("trigger", () => {
  test("two days of clicks 47% pricier at about the same traffic is a spike", () => {
    // Pricier views (CPM +40%), CTR about the same: the auction got dearer.
    const hit = findCostSpike(THURSDAY, lastDays(2, { spend: 28_000, clicks: 190, impressions: 20_000 }));
    assert.ok(hit);
    assert.equal(hit.metric, "cpc");
    assert.equal(hit.days, 2);
    assert.equal(hit.start, "2026-11-03");
    assert.equal(hit.end, "2026-11-04");
    assert.equal(Math.round(hit.change * 100), 47);
    assert.equal(hit.hint, "auction");
    assert.equal(hit.units, 380);
    assert.equal(hit.usualUnits, 400);
    // Paid above the usual price: 2 x (28 000 - 190 x 100) grosze.
    assert.equal(hit.extraCost, 18_000);

    const alert = buildCostAlert(hit);
    assert.equal(alert.id, "cost-cpc-23850000000001-2026-11-03");
    assert.equal(alert.label, "CPC");
    assert.equal(alert.severity, "medium");
    assert.equal(alert.title, "Od 2 dni kliknięcie w tej kampanii kosztuje o 47% więcej niż zwykle we wtorki i środy");
    assert.equal(
      alert.description,
      "We wtorek i środę: kliknięcie kosztowało średnio 1,47 zł, a zwykle w te dni 1,00 zł. " +
        "Kliknięć było podobnie: 380 wobec ok. 400."
    );
    assert.match(alert.why, /^Za ten sam budżet dostajemy mniej kliknięć/);
    assert.match(alert.action, /^Drożeją same wyświetlenia \(o 40%\)/);
    for (const text of [alert.title, alert.description, alert.why, alert.action]) {
      assert.doesNotMatch(text, SALES_WORDS);
    }
  });

  test("the same budget buying a third fewer clicks is a spike, pinned on the ads", () => {
    // Fixed budget, same views and their price, CTR -30%: the ads got weaker.
    const hit = findCostSpike(THURSDAY, lastDays(2, { spend: 20_000, clicks: 140, impressions: 20_000 }));
    assert.ok(hit);
    assert.equal(hit.hint, "ads-weaker");
    const alert = buildCostAlert(hit);
    assert.match(alert.description, / Kliknięć było mniej: 280 wobec ok\. 400\.$/);
    assert.equal(
      alert.action,
      "Reklamy są rzadziej klikane (klikalność spadła z 1,00% do 0,70%), więc każde kliknięcie wychodzi drożej. " +
        "Sprawdzamy kreacje i to, komu się wyświetlają; w razie potrzeby przygotujemy nowe."
    );
  });

  test("deeper or longer spikes are Ważne", () => {
    const deep = findCostSpike(THURSDAY, lastDays(2, { spend: 33_000, clicks: 200, impressions: 22_000 }));
    assert.ok(deep);
    assert.equal(costSeverity(deep), "high");
    const long = findCostSpike(THURSDAY, lastDays(3, { spend: 28_000, clicks: 195, impressions: 20_000 }));
    assert.ok(long);
    assert.equal(long.days, 3);
    assert.equal(costSeverity(long), "high");
    assert.match(buildCostAlert(long).title, /^Od 3 dni .* w poniedziałki, wtorki i środy$/);
  });

  test("a week-long spike reads as a week", () => {
    const hit = findCostSpike(THURSDAY, lastDays(9, { spend: 28_000, clicks: 195, impressions: 20_000 }));
    assert.ok(hit);
    assert.equal(hit.days, 7);
    assert.equal(hit.capped, true);
    const alert = buildCostAlert(hit);
    assert.equal(alert.title, "Od tygodnia kliknięcie w tej kampanii kosztuje o 44% więcej niż zwykle");
    assert.match(alert.description, /^W ostatnim tygodniu: /);
  });
});

describe("weekday baseline", () => {
  test("Tuesdays and Wednesdays that are always pricier are not a spike", () => {
    // Every week Tuesday and Wednesday clicks cost 60% more. Against the
    // plain average of the last weeks they would read as a spike; against
    // other Tuesdays and Wednesdays they are their usual selves.
    const s = campaign((date) => {
      const wd = weekdayOf(date);
      return wd === 2 || wd === 3 ? { spend: 32_000, clicks: 200, impressions: 21_000 } : { ...BASE };
    });
    assert.equal(findCostSpike(THURSDAY, s), null);
    const wednesday = judgeCostDay(s.days, "cpc", "2026-11-04");
    assert.ok(wednesday);
    assert.equal(wednesday.change, 0);
    assert.equal(wednesday.spiked, false);
  });

  test("a Wednesday pricier than other Wednesdays is judged against them", () => {
    // Usual Wednesday CPC 1,60 zł; this one 2,40 zł (+50%), Tuesday too.
    const s = campaign((date, ago) => {
      const wd = weekdayOf(date);
      const usual = wd === 2 || wd === 3 ? { spend: 32_000, clicks: 200, impressions: 21_000 } : { ...BASE };
      return ago <= 2 ? { ...usual, spend: usual.spend * 1.5 } : usual;
    });
    const hit = findCostSpike(THURSDAY, s);
    assert.ok(hit);
    assert.equal(Math.round(hit.change * 100), 50);
    assert.equal(Math.round(hit.usual), 160);
  });

  test("a weekday with fewer than 3 weeks of history isn't judged", () => {
    // A campaign that started 15 days ago: two Wednesdays before yesterday.
    const s = campaign((_, ago) =>
      ago > 15 ? null : ago <= 2 ? { spend: 30_000, clicks: 200, impressions: 20_000 } : { ...BASE }
    );
    assert.equal(judgeCostDay(s.days, "cpc", "2026-11-04"), null);
    assert.equal(findCostSpike(THURSDAY, s), null);
  });
});

describe("no trigger on noise or low volume", () => {
  test("one pricey day is auction weather", () => {
    assert.equal(findCostSpike(THURSDAY, lastDays(1, { spend: 32_000, clicks: 200, impressions: 20_000 })), null);
  });

  test("a gap before yesterday ends the run", () => {
    const s = campaign((_, ago) =>
      ago === 2 ? null : ago <= 3 ? { spend: 30_000, clicks: 200, impressions: 20_000 } : { ...BASE }
    );
    assert.equal(findCostSpike(THURSDAY, s), null);
  });

  test("under 40% is ordinary wobble", () => {
    assert.equal(findCostSpike(THURSDAY, lastDays(3, { spend: 26_000, clicks: 200, impressions: 20_000 })), null);
  });

  test("a campaign with few clicks a day is left alone, even at +80%", () => {
    const small: CostDay = { spend: 6_000, clicks: 20, impressions: 900 };
    assert.equal(findCostSpike(THURSDAY, lastDays(3, { spend: 10_800, clicks: 20, impressions: 900 }, small)), null);
  });

  test("a campaign spending under 50 zł a day is left alone", () => {
    const cheap: CostDay = { spend: 4_000, clicks: 80, impressions: 8_000 };
    assert.equal(findCostSpike(THURSDAY, lastDays(3, { spend: 7_000, clicks: 80, impressions: 8_000 }, cheap)), null);
  });

  test("buying much more traffic is a bigger budget, not a spike", () => {
    // Clicks +50% at a 45% higher CPC: spend more than doubled.
    assert.equal(findCostSpike(THURSDAY, lastDays(2, { spend: 43_500, clicks: 300, impressions: 30_000 })), null);
  });

  test("half the clicks gone is a delivery problem, not a price", () => {
    assert.equal(findCostSpike(THURSDAY, lastDays(2, { spend: 16_000, clicks: 80, impressions: 12_000 })), null);
  });
});

describe("views (CPM)", () => {
  test("pricier views with pricier clicks too make a CPM card", () => {
    // CPM +50%, CPC +25% (not a CPC spike), views a sixth fewer.
    const hit = findCostSpike(THURSDAY, lastDays(2, { spend: 25_000, clicks: 200, impressions: 16_667 }));
    assert.ok(hit);
    assert.equal(hit.metric, "cpm");
    assert.equal(hit.hint, "views");
    const alert = buildCostAlert(hit);
    assert.equal(alert.id, "cost-cpm-23850000000001-2026-11-03");
    assert.equal(alert.label, "CPM");
    assert.equal(alert.title, "Od 2 dni wyświetlenia w tej kampanii są o 50% droższe niż zwykle we wtorki i środy");
    assert.equal(
      alert.description,
      "We wtorek i środę: tysiąc wyświetleń kosztował średnio 15,00 zł, a zwykle w te dni 10,00 zł. " +
        "Wyświetleń było mniej: 33 334 wobec ok. 40 000."
    );
    assert.match(alert.why, /^Za te same pieniądze reklamy zobaczy mniej osób\./);
  });

  test("pricier views that bring more clicks each are not a cost problem", () => {
    // CPM +50% but CTR +50% too: the CPC didn't move (normal on search).
    assert.equal(findCostSpike(THURSDAY, lastDays(2, { spend: 30_000, clicks: 300, impressions: 20_000 })), null);
  });

  test("a reach campaign without clicks to speak of is judged on views alone", () => {
    const reach: CostDay = { spend: 20_000, clicks: 8, impressions: 40_000 };
    const hit = findCostSpike(THURSDAY, lastDays(2, { spend: 29_000, clicks: 8, impressions: 40_000 }, reach));
    assert.ok(hit);
    assert.equal(hit.metric, "cpm");
  });
});

describe("hint", () => {
  test("CPC = CPM / CTR: which one moved says where to look", () => {
    assert.equal(chooseCostHint("cpc", -0.3, 0.05), "ads-weaker");
    assert.equal(chooseCostHint("cpc", -0.05, 0.45), "auction");
    assert.equal(chooseCostHint("cpc", -0.25, 0.3), "both");
    assert.equal(chooseCostHint("cpc", -0.1, 0.1), "unclear");
    assert.equal(chooseCostHint("cpc", null, null), "unclear");
    assert.equal(chooseCostHint("cpm", -0.3, 0.5), "views");
  });
});

describe("the list", () => {
  test("one card per campaign, at most three, the most money at stake first", () => {
    const spiked = (id: string, spend: number) =>
      campaign((_, ago) => (ago <= 2 ? { spend: spend * 1.5, clicks: 200, impressions: 20_000 } : { spend, clicks: 200, impressions: 20_000 }), {
        campaignId: id,
        name: `Kampania ${id}`,
      });
    const hits = findCostSpikes({
      today: THURSDAY,
      campaigns: [spiked("1", 10_000), spiked("2", 40_000), spiked("3", 20_000), spiked("4", 30_000)],
    });
    assert.equal(hits.length, MAX_ALERTS);
    assert.deepEqual(
      hits.map((h) => h.campaignId),
      ["2", "4", "3"]
    );
  });

  test("a steady account has nothing to say", () => {
    assert.deepEqual(findCostSpikes({ today: THURSDAY, campaigns: [campaign(() => ({ ...BASE }))] }), []);
  });
});

describe("ids", () => {
  test("one e-mail per run, keyed by metric and campaign", () => {
    assert.equal(costAnnouncedPrefix("cost-cpc-23850000000001-2026-11-03"), "cost-cpc-23850000000001-");
    assert.equal(costAnnouncedPrefix("cost-cpm-123-2026-11-03"), "cost-cpm-123-");
    assert.equal(costAnnouncedPrefix("cost-ctr-123-2026-11-03"), null);
    assert.equal(costAnnouncedPrefix("cost-cpc-1_2-2026-11-03"), null);
    assert.equal(costAnnouncedPrefix("streak-cpc-2026-11-03"), null);
  });

  test("a CPC spike stands in for the older 3-days-vs-14 campaign CPC alert", () => {
    assert.equal(supersededByCost({ metric: "cpc", campaignId: "123" }), "camp-123-cpc");
    assert.equal(supersededByCost({ metric: "cpm", campaignId: "123" }), null);
  });
});

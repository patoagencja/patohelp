import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  addDaysIso,
  buildBurnoutAlert,
  burnoutAnnouncedPrefix,
  burnoutDay,
  burnoutWindowStart,
  findBurnout,
  findBurnouts,
  MAX_ALERTS,
  MAX_RUN_DAYS,
  type AdsetDay,
  type AdsetSeries,
} from "./burnout.ts";

// 2026-11-05 is a Thursday: yesterday = Wednesday 4.11.
const THURSDAY = "2026-11-05";

/** One ad set day from what the card talks about: views, frequency, CTR. */
function day(impressions: number, frequency: number, ctr: number, spend = 15_000): AdsetDay {
  return {
    impressions,
    reach: Math.round(impressions / frequency),
    clicks: Math.round(impressions * ctr),
    spend,
  };
}

// A healthy, mid-size prospecting ad set (fictional): 10 000 views a day,
// 1.5 views per person, 2% CTR, 150 zł a day.
const HEALTHY = day(10_000, 1.5, 0.02);

/**
 * 14 full days before `today`: `shape(ago)` for the days it returns a value
 * for (ago = 1 is yesterday), HEALTHY elsewhere.
 */
function series(
  today: string,
  shape: (ago: number, date: string) => AdsetDay | null | undefined,
  over: Partial<AdsetSeries> = {}
): AdsetSeries {
  const days: Record<string, AdsetDay> = {};
  for (let ago = 1; ago <= 14; ago++) {
    const date = addDaysIso(today, -ago);
    const shaped = shape(ago, date);
    if (shaped === null) continue; // a gap
    days[date] = shaped ?? HEALTHY;
  }
  return {
    adsetId: "120200000000001",
    adsetName: "Remarketing 30 dni",
    campaignId: "120200000000000",
    campaignName: "Drzwi Lipa | Ruch",
    days,
    ...over,
  };
}

/** The textbook wear: four days of more repetition and fewer clicks. */
const WEARING: Record<number, AdsetDay> = {
  4: day(10_000, 1.4, 0.02),
  3: day(10_000, 1.6, 0.017),
  2: day(10_000, 1.85, 0.014),
  1: day(10_000, 2.1, 0.011),
};

const SALES_WORDS = /sprzeda|zakup|zamówie|koszyk|przych|roas|konwersj|kupuj/i;

describe("frequency from impressions and reach", () => {
  test("a day is read only with enough views and a reach", () => {
    const d = burnoutDay("2026-11-04", { impressions: 12_000, reach: 8_000, clicks: 240, spend: 9_000 });
    assert.ok(d);
    assert.equal(d.frequency, 1.5);
    assert.equal(d.ctr, 0.02);
    assert.equal(burnoutDay("2026-11-04", { impressions: 900, reach: 600, clicks: 20, spend: 9_000 }), null);
    assert.equal(burnoutDay("2026-11-04", { impressions: 12_000, reach: null, clicks: 240, spend: 9_000 }), null);
    assert.equal(burnoutDay("2026-11-04", { impressions: 12_000, reach: 0, clicks: 240, spend: 9_000 }), null);
    assert.equal(burnoutDay("2026-11-04", undefined), null);
  });

  test("the window covers the run and the same weekday a week before", () => {
    assert.equal(burnoutWindowStart(THURSDAY), "2026-10-28");
    assert.equal(addDaysIso(THURSDAY, -8), burnoutWindowStart(THURSDAY));
  });
});

describe("trigger", () => {
  test("frequency up and CTR down for 4 days in a row is a burnout", () => {
    const hit = findBurnout(THURSDAY, series(THURSDAY, (ago) => WEARING[ago]));
    assert.ok(hit);
    assert.equal(hit.days, 4);
    assert.equal(hit.start, "2026-11-01");
    assert.equal(hit.end, "2026-11-04");
    assert.ok(Math.abs(hit.frequencyFrom - 1.4) < 0.01);
    assert.ok(Math.abs(hit.frequencyTo - 2.1) < 0.01);
    assert.equal(hit.ctrFrom, 0.02);
    assert.equal(hit.ctrTo, 0.011);
    assert.ok(Math.abs(hit.ctrChange + 0.45) < 1e-9);
    assert.equal(hit.dailySpend, 15_000);
  });

  test("the card says what to do and shows the evidence", () => {
    const hit = findBurnout(THURSDAY, series(THURSDAY, (ago) => WEARING[ago]));
    assert.ok(hit);
    const alert = buildBurnoutAlert(hit);
    assert.equal(alert.id, "burnout-120200000000001-2026-11-01");
    assert.equal(alert.severity, "high");
    assert.equal(alert.title, "Czas na nową kreację w zestawie „Remarketing 30 dni”");
    assert.equal(
      alert.description,
      "Od 4 dni odbiorcy widzą te reklamy coraz częściej (z 1,4 do 2,1 razy dziennie) " +
        "i coraz rzadziej w nie klikają (klikalność z 2,00% do 1,10%)."
    );
    assert.match(alert.action, /nową kreację/);
    assert.equal(Math.round(alert.changePct), -45);
    // Engagement clients read these too: never a sales word.
    for (const text of [alert.title, alert.description, alert.why, alert.action]) {
      assert.doesNotMatch(text, SALES_WORDS);
    }
  });

  test("a milder drop is a note, not Ważne", () => {
    const mild: Record<number, AdsetDay> = {
      3: day(20_000, 1.5, 0.02),
      2: day(20_000, 1.65, 0.018),
      1: day(20_000, 1.8, 0.0155),
    };
    const hit = findBurnout(THURSDAY, series(THURSDAY, (ago) => mild[ago] ?? day(20_000, 1.6, 0.02)));
    assert.ok(hit);
    assert.equal(hit.days, 3);
    assert.equal(buildBurnoutAlert(hit).severity, "medium");
  });

  test("a long wear is reported over the last 5 days at most", () => {
    const hit = findBurnout(
      THURSDAY,
      series(THURSDAY, (ago) => (ago <= 7 ? day(10_000, 2.6 - ago * 0.15, 0.01 + ago * 0.0015) : undefined))
    );
    assert.ok(hit);
    assert.equal(hit.days, MAX_RUN_DAYS);
    assert.equal(hit.start, addDaysIso(THURSDAY, -MAX_RUN_DAYS));
  });

  test("a flat day inside the run still counts (reach and CTR wobble a little)", () => {
    const wobbly: Record<number, AdsetDay> = {
      ...WEARING,
      // CTR 1.4% -> 1.43% (+2%) and frequency 1.85 -> 1.83 (-1%): flat.
      2: day(10_000, 1.86, 0.014),
      1: day(10_000, 1.83, 0.0143),
    };
    // Yesterday didn't recover, so the run still ends yesterday, and over
    // the four days (CTR 2.0% -> 1.43%, frequency 1.4 -> 1.83) the move is
    // still clear.
    const hit = findBurnout(THURSDAY, series(THURSDAY, (ago) => wobbly[ago]));
    assert.ok(hit);
    assert.equal(hit.days, 4);
  });
});

describe("no trigger on noise or low volume", () => {
  test("the same shape on a small ad set is chance, not wear", () => {
    // 1 500 views a day: 30 clicks -> 17 clicks is within the noise.
    const small: Record<number, AdsetDay> = {
      4: day(1_500, 1.4, 0.02, 9_000),
      3: day(1_500, 1.6, 0.017, 9_000),
      2: day(1_500, 1.85, 0.014, 9_000),
      1: day(1_500, 2.1, 0.011, 9_000),
    };
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => small[ago] ?? day(1_500, 1.5, 0.02, 9_000))), null);
  });

  test("an ad set spending under 50 zł a day is left alone", () => {
    const cheap = Object.fromEntries(
      Object.entries(WEARING).map(([ago, d]) => [ago, { ...d, spend: 3_000 }])
    ) as Record<number, AdsetDay>;
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => cheap[ago])), null);
  });

  test("days under 1 000 views break the run", () => {
    const thin: Record<number, AdsetDay> = { ...WEARING, 3: day(900, 1.6, 0.017) };
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => thin[ago])), null);
  });

  test("a CTR that bounced back mid-way is not a run of 3 days", () => {
    const bounce: Record<number, AdsetDay> = { ...WEARING, 2: day(10_000, 1.85, 0.019) };
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => bounce[ago])), null);
  });

  test("a missing day ends the run - a gap is never a trend", () => {
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => (ago === 3 ? null : WEARING[ago]))), null);
  });

  test("a trend that already turned yesterday is not today's news", () => {
    const turned: Record<number, AdsetDay> = {
      5: day(10_000, 1.4, 0.02),
      4: day(10_000, 1.6, 0.017),
      3: day(10_000, 1.85, 0.014),
      2: day(10_000, 2.1, 0.011),
      1: day(10_000, 1.5, 0.02),
    };
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => turned[ago])), null);
  });

  test("frequency barely above one view a day is not blamed on wear", () => {
    const broad: Record<number, AdsetDay> = {
      4: day(30_000, 1.02, 0.02),
      3: day(30_000, 1.08, 0.017),
      2: day(30_000, 1.14, 0.014),
      1: day(30_000, 1.2, 0.011),
    };
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => broad[ago] ?? day(30_000, 1.05, 0.02))), null);
  });

  test("CTR falling at a steady frequency is not wear (other alerts cover it)", () => {
    const steady: Record<number, AdsetDay> = {
      4: day(10_000, 1.8, 0.02),
      3: day(10_000, 1.82, 0.017),
      2: day(10_000, 1.84, 0.014),
      1: day(10_000, 1.85, 0.011),
    };
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => steady[ago] ?? day(10_000, 1.9, 0.02))), null);
  });
});

describe("weekly rhythm", () => {
  test("a weekend that always repeats more and clicks less is not wear", () => {
    // Monday 9.11: yesterday Sunday. Every week Friday -> Sunday the ad set
    // repeats more and clicks less, and Monday it is back. Without the
    // week-ago check Friday-Sunday would read as a 3-day burnout.
    const monday = "2026-11-09";
    const weekend = (date: string): AdsetDay | undefined => {
      const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (wd === 5) return day(10_000, 1.4, 0.02);
      if (wd === 6) return day(10_000, 1.7, 0.016);
      if (wd === 0) return day(10_000, 2.0, 0.012);
      return day(10_000, 1.45, 0.021);
    };
    const s = series(monday, (_, date) => weekend(date));
    assert.equal(findBurnout(monday, s), null);
    // The very same three days with a normal Sunday a week before: wear.
    const fresh = series(monday, (ago, date) => (ago === 8 ? day(10_000, 1.3, 0.021) : weekend(date)));
    const hit = findBurnout(monday, fresh);
    assert.ok(hit);
    assert.equal(hit.days, 3);
    assert.equal(hit.start, "2026-11-06");
  });

  test("without the same weekday a week before nothing is said", () => {
    assert.equal(findBurnout(THURSDAY, series(THURSDAY, (ago) => (ago === 8 ? null : WEARING[ago]))), null);
  });
});

describe("the list", () => {
  test("at most three cards, the biggest spenders first", () => {
    const adsets = [5_000, 40_000, 9_000, 20_000].map((spend, i) =>
      series(
        THURSDAY,
        (ago) => {
          const d = WEARING[ago] ?? HEALTHY;
          return { ...d, spend };
        },
        { adsetId: `12020000000010${i}`, adsetName: `Zestaw ${i}` }
      )
    );
    const hits = findBurnouts({ today: THURSDAY, adsets });
    assert.equal(hits.length, MAX_ALERTS);
    assert.deepEqual(
      hits.map((h) => h.adsetName),
      ["Zestaw 1", "Zestaw 3", "Zestaw 2"]
    );
  });

  test("a healthy account has nothing to say", () => {
    assert.deepEqual(findBurnouts({ today: THURSDAY, adsets: [series(THURSDAY, () => undefined)] }), []);
  });
});

describe("announced prefix", () => {
  test("one e-mail per run, keyed by the ad set", () => {
    assert.equal(burnoutAnnouncedPrefix("burnout-120200000000001-2026-11-01"), "burnout-120200000000001-");
    assert.equal(burnoutAnnouncedPrefix("streak-sales-2026-11-01"), null);
    assert.equal(burnoutAnnouncedPrefix("burnout-12_3-2026-11-01"), null);
    assert.equal(burnoutAnnouncedPrefix("burnout-123"), null);
  });
});

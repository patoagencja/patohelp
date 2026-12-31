import assert from "node:assert/strict";
import { describe, test } from "node:test";

import * as streaks from "../alerts/streaks.ts";
import {
  addDaysIso,
  detectDrop,
  diagnoseDrop,
  judgeWindow,
  signedPct,
  ALSO_MIN,
  BASELINE_WEEKS,
  DIAGNOSE_READ_DAYS,
  DROP_TOLERANCE,
  LIKELY_MIN,
  MIN_BASELINE_WEEKS,
  MIN_DAILY_CLICKS,
  MIN_DAILY_IMPRESSIONS,
  MIN_DAILY_ORDERS,
  MIN_DAILY_SALES,
  MIN_DAILY_SPEND,
  MIN_DAILY_VISITS,
  NOISE_Z,
  STILL_DOWN,
  type CampaignSeries,
  type DiagDay,
  type DiagnoseInput,
  type Outage,
} from "./drop.ts";

// 2026-11-05 is a Thursday: yesterday = Wednesday 4.11.
const TODAY = "2026-11-05";
const YESTERDAY = "2026-11-04";
// Warsaw in November: UTC+1.
const OFFSET = 60;

/** Multipliers of one day against the usual engagement account. */
interface Shape {
  spend?: number;
  cpm?: number;
  ctr?: number;
  /** Visits per ad click (the paid share of the site's traffic). */
  visits?: number;
  /** Visits from outside the ads. */
  unpaid?: number;
  /** Shops: orders per visit, sales per order. */
  cr?: number;
  aov?: number;
  /** Meta: impressions per person a day. */
  freq?: number;
}

/**
 * The usual account: 1 000 zł a day, CPM 10 zł, CTR 1% (1 000 clicks), 800
 * visits from the ads + 400 from elsewhere (paid share 2/3); a shop sells to
 * 5% of visits (60 orders) at 200 zł each. Meta reports 1,2 impressions per
 * person a day.
 */
function day(s: Shape = {}, shop = false, unpaidBase = 400): DiagDay {
  const spend = 100_000 * (s.spend ?? 1);
  const impressions = spend / (s.cpm ?? 1); // 1 grosz an impression = CPM 10 zł
  const clicks = impressions * 0.01 * (s.ctr ?? 1);
  const sessions = clicks * 0.8 * (s.visits ?? 1) + unpaidBase * (s.unpaid ?? 1);
  const out: DiagDay = {
    spend,
    impressions,
    clicks,
    sessions,
    freqImpressions: impressions * 0.6,
    reach: (impressions * 0.6) / (1.2 * (s.freq ?? 1)),
  };
  if (shop) {
    out.orders = sessions * 0.05 * (s.cr ?? 1);
    out.sales = out.orders * 20_000 * (s.aov ?? 1);
  }
  return out;
}

/** Every full day before TODAY; `recent(ago)` shapes the last days (ago 1 = yesterday). */
function history(
  recent: (ago: number) => Shape | null = () => null,
  shop = false,
  unpaidBase = 400
): Record<string, DiagDay> {
  const days: Record<string, DiagDay> = {};
  for (let ago = 1; ago <= DIAGNOSE_READ_DAYS; ago++) {
    days[addDaysIso(TODAY, -ago)] = day(recent(ago) ?? {}, shop, unpaidBase);
  }
  return days;
}

/** Non-breaking spaces (thousands, "zł") read as plain ones in the assertions. */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\u00a0/g, " ");

const input = (days: Record<string, DiagDay>, extra: Partial<DiagnoseInput> = {}): DiagnoseInput => ({
  today: TODAY,
  shop: false,
  days,
  utcOffsetMin: OFFSET,
  ...extra,
});

/** Yesterday only. */
const lastDay = (s: Shape) => (ago: number) => (ago === 1 ? s : null);
/** The last 3 days. */
const last3 = (s: Shape) => (ago: number) => (ago <= 3 ? s : null);

/** Warsaw wall clock -> epoch ms (UTC+1 in November). */
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00Z`) - OFFSET * 60_000;

const allText = (d: NonNullable<ReturnType<typeof diagnoseDrop>>) =>
  [
    d.headline,
    d.numbers,
    d.unclear ?? "",
    ...[d.likely, ...d.also].flatMap((c) => (c ? [c.title, c.short, c.evidence, c.action] : [])),
    ...d.ruledOut,
    ...d.unchecked,
  ].join(" ");

describe("same baseline as the streak alerts", () => {
  test("the thresholds are the streaks' own", () => {
    assert.equal(DROP_TOLERANCE, streaks.STREAK_TOLERANCE);
    assert.equal(NOISE_Z, streaks.NOISE_Z);
    assert.equal(BASELINE_WEEKS, streaks.BASELINE_WEEKS);
    assert.equal(MIN_BASELINE_WEEKS, streaks.MIN_BASELINE_WEEKS);
    assert.equal(STILL_DOWN, streaks.HINT_TOLERANCE);
    assert.equal(MIN_DAILY_SPEND, streaks.MIN_DAILY_SPEND);
    assert.equal(MIN_DAILY_CLICKS, streaks.MIN_DAILY_CLICKS);
    assert.equal(MIN_DAILY_IMPRESSIONS, streaks.MIN_DAILY_IMPRESSIONS);
    assert.equal(MIN_DAILY_VISITS, streaks.MIN_DAILY_VISITS);
    assert.equal(MIN_DAILY_ORDERS, streaks.MIN_DAILY_ORDERS);
    assert.equal(MIN_DAILY_SALES, streaks.MIN_DAILY_SALES);
    // The streak scan reads far enough back for the diagnosis.
    assert.ok(DIAGNOSE_READ_DAYS <= streaks.STREAK_WINDOW_DAYS);
  });

  test("one day is judged exactly like streaks' judgeDay", () => {
    for (const shop of [false, true]) {
      for (const m of [0.5, 0.62, 0.69, 0.7, 0.71, 0.75, 0.9, 1, 1.4]) {
        const days = history(lastDay({ spend: m, unpaid: m, cr: m }), shop);
        for (const key of shop ? (["sales", "orders"] as const) : (["sessions", "clicks"] as const)) {
          const mine = judgeWindow(days, key, [YESTERDAY]);
          const theirs = streaks.judgeDay({ today: TODAY, shop, days }, key, YESTERDAY);
          assert.equal(mine?.bad, theirs?.bad, `${key} x${m}`);
          if (mine && theirs) assert.ok(Math.abs(mine.change - theirs.change) < 1e-9);
        }
      }
    }
  });
});

describe("detectDrop", () => {
  test("nothing dropped: no card", () => {
    assert.equal(detectDrop(input(history())), null);
    assert.equal(diagnoseDrop(input(history())), null);
    // -20% is weather, not a drop.
    assert.equal(diagnoseDrop(input(history(lastDay({ spend: 0.8, unpaid: 0.8 })))), null);
  });

  test("yesterday alone, clearly under the same weekday", () => {
    const f = detectDrop(input(history(lastDay({ spend: 0.5 }))));
    assert.ok(f);
    assert.equal(f.window, "yesterday");
    assert.deepEqual(f.dates, [YESTERDAY]);
    assert.equal(f.key, "sessions");
  });

  test("the last 3 days together, when each of them is down", () => {
    // -26% a day: each day alone is under the 30% bar ... (and so is the window)
    assert.equal(detectDrop(input(history(last3({ spend: 0.74, unpaid: 0.74 })))), null);
    // ... a deeper 3 days that yesterday still shares is one window.
    const f = detectDrop(input(history((ago) => (ago === 1 ? { spend: 0.75, unpaid: 0.75 } : ago <= 3 ? { spend: 0.55, unpaid: 0.55 } : null))));
    assert.ok(f);
    assert.equal(f.window, "3days");
    assert.deepEqual(f.dates, ["2026-11-02", "2026-11-03", YESTERDAY]);
  });

  test("a slump that already recovered yesterday is not explained", () => {
    const days = history((ago) => (ago === 1 ? {} : ago <= 3 ? { spend: 0.3, unpaid: 0.3 } : null));
    assert.equal(detectDrop(input(days)), null);
  });

  test("engagement: visits first, then ad clicks", () => {
    // No GA4 at all: clicks are the key.
    const days = history(lastDay({ spend: 0.5 }));
    for (const d of Object.values(days)) delete d.sessions;
    assert.equal(detectDrop(input(days))?.key, "clicks");
  });

  test("shops: sales first; a shop without sales data is read on traffic", () => {
    assert.equal(detectDrop(input(history(lastDay({ cr: 0.5 }), true), { shop: true }))?.key, "sales");
    const noSales = history(lastDay({ spend: 0.5 }));
    assert.equal(detectDrop(input(noSales, { shop: true }))?.key, "sessions");
  });

  test("missing data is not a drop", () => {
    const gap = history(lastDay({ spend: 0.3, unpaid: 0.3 }));
    delete gap[YESTERDAY];
    assert.equal(detectDrop(input(gap)), null);
    // Two weeks of baseline is too little.
    const young = history(lastDay({ spend: 0.3, unpaid: 0.3 }));
    for (const w of [3, 4]) delete young[addDaysIso(YESTERDAY, -7 * w)];
    assert.equal(detectDrop(input(young)), null);
  });
});

describe("each cause can win", () => {
  test("ads spent less: names the campaign that stopped", () => {
    const days = history(lastDay({ spend: 0.5 }));
    const campaigns: Record<string, CampaignSeries> = {
      a: { name: "Zimowa wyprzedaż", spend: {} },
      b: { name: "Marka - wyszukiwarka", spend: {} },
    };
    for (const [date, d] of Object.entries(days)) {
      const half = (d.spend ?? 0) / 2;
      // Yesterday only "Marka" spent (its usual half).
      (campaigns.a.spend as Record<string, number>)[date] = date === YESTERDAY ? 0 : half;
      (campaigns.b.spend as Record<string, number>)[date] = date === YESTERDAY ? 100_000 * 0.5 : half;
    }
    const d = diagnoseDrop(input(days, { campaigns }));
    assert.ok(d?.likely);
    assert.equal(d.likely.id, "spend");
    assert.equal(d.likely.title, "Reklamy wydały mniej");
    assert.match(plain(d.likely.evidence), /Na reklamy poszło 500 zł, a zwykle w środy ok\. 1 000 zł \(−50%\)/);
    assert.match(plain(d.likely.evidence), /Kampania „Zimowa wyprzedaż” nic nie wydała - jest wstrzymana albo wyczerpała budżet/);
    assert.equal(d.headline, "Wczoraj wizyt na stronie było o 33% mniej niż zwykle w środy");
    assert.equal(plain(d.numbers), "800 wizyt, a zwykle w środy ok. 1 200");
    // CPM and CTR held: ruled out, with their numbers.
    assert.ok(d.ruledOut.includes("koszt wyświetleń bez zmian"));
    assert.ok(d.ruledOut.includes("klikalność bez zmian"));
  });

  test("pricier impressions", () => {
    const d = diagnoseDrop(input(history(lastDay({ cpm: 1.6 }))));
    assert.equal(d?.likely?.id, "cpm");
    assert.match(plain(d.likely.evidence), /Tysiąc wyświetleń reklam kosztował 16,00 zł zamiast zwykłych ok\. 10,00 zł \(\+60%\)/);
    assert.ok(d.ruledOut.includes("wydatki na reklamy bez zmian"));
  });

  test("lower CTR, frequency steady", () => {
    const d = diagnoseDrop(input(history(lastDay({ ctr: 0.55 }))));
    assert.equal(d?.likely?.id, "ctr");
    assert.match(plain(d.likely.evidence), /Kliknięciem kończyło się 0,55% wyświetleń reklam zamiast zwykłych 1,00% \(−45%\)/);
    assert.ok(d.ruledOut.includes("częstotliwość bez zmian"));
  });

  test("lower CTR without Meta reach: frequency is named as not checked", () => {
    const days = history(lastDay({ ctr: 0.55 }));
    for (const x of Object.values(days)) {
      delete x.reach;
      delete x.freqImpressions;
    }
    const d = diagnoseDrop(input(days));
    assert.equal(d?.likely?.id, "ctr");
    assert.ok(d.unchecked.includes("częstotliwość - brak danych z Meta"));
  });

  test("fatigue: frequency rising behind the lower CTR", () => {
    const d = diagnoseDrop(input(history(lastDay({ ctr: 0.55, freq: 1.5 }))));
    assert.equal(d?.likely?.id, "fatigue");
    assert.match(plain(d.likely.evidence), /1,8 raza dziennie zamiast zwykłych ok\. 1,2 \(\+50%\), a klikalność spadła o 45%/);
    // Fatigue stands in for the CTR cause - not both.
    assert.ok(!d.also.some((c) => c.id === "ctr"));
  });

  test("traffic mix: the ads clicked as usual, fewer visits from elsewhere", () => {
    // A site that gets two thirds of its visits outside the ads.
    const d = diagnoseDrop(input(history(lastDay({ unpaid: 0.4 }), false, 1600), { paidShare: 1 / 3 }));
    assert.equal(d?.likely?.id, "mix");
    assert.match(plain(d.likely.evidence), /Kliknięć w reklamy tyle co zwykle \(0%\), a wizyt o 40% mniej/);
    assert.match(plain(d.likely.evidence), /Zwykle dają ok\. 67% ruchu/);
    // The tag could be half-broken too - said, but second.
    assert.equal(d.also[0]?.id, "tracking");
    assert.equal(d.also[0]?.tracking, "visits");
  });

  test("tracking: visits collapse while the ads click as usual", () => {
    const d = diagnoseDrop(input(history(lastDay({ visits: 0.05, unpaid: 0.05 })), { paidShare: 2 / 3 }));
    assert.equal(d?.likely?.id, "tracking");
    assert.equal(d.likely.tracking, "visits");
    assert.match(plain(d.likely.evidence), /Reklamy dały 1 000 kliknięć, tyle co zwykle, a Analytics zanotował tylko 60 wizyt \(−95%\)/);
  });

  test("tracking: the site guard saw an outage yesterday", () => {
    const outages: Outage[] = [{ kind: "site", start: at(YESTERDAY, "09:00"), end: at(YESTERDAY, "19:20") }];
    const d = diagnoseDrop(
      input(history(lastDay({ visits: 0.5, unpaid: 0.5 })), { outages, watched: { site: true, flow: true } })
    );
    assert.equal(d?.likely?.id, "tracking");
    assert.equal(d.likely.tracking, "site");
    assert.equal(d.likely.title, "Strona nie działała");
    assert.equal(
      plain(d.likely.evidence),
      "Przez 10 godz. 20 min (04.11, 09:00–19:20) strona nie odpowiadała - kto wtedy wchodził, widział błąd."
    );
    assert.ok(!d.ruledOut.includes("strona działała"));
    // The visits the outage took out are not "traffic that went elsewhere".
    assert.ok(!d.also.some((c) => c.id === "mix"));
  });

  test("an outage leads the wording even when the visits collapse scores higher", () => {
    const outages: Outage[] = [{ kind: "site", start: at(YESTERDAY, "08:40"), end: at(YESTERDAY, "15:05") }];
    const d = diagnoseDrop(input(history(lastDay({ visits: 0.55, unpaid: 0.55 })), { outages, paidShare: 2 / 3 }));
    assert.equal(d?.likely?.tracking, "site");
    assert.match(plain(d.likely?.evidence), /^Przez 6 godz\. 25 min \(04\.11, 08:40–15:05\) strona nie odpowiadała/);
    assert.ok(!d.also.some((c) => c.id === "mix"));
  });

  test("an outage outside the window explains nothing, and clicks never blame the site", () => {
    const today: Outage[] = [{ kind: "site", start: at(TODAY, "08:00"), end: at(TODAY, "09:00"), ongoing: true }];
    const d = diagnoseDrop(input(history(lastDay({ spend: 0.5 })), { outages: today, watched: { site: true } }));
    assert.equal(d?.likely?.id, "spend");
    assert.ok(d.ruledOut.includes("strona działała"));
    const days = history(lastDay({ spend: 0.5 }));
    for (const x of Object.values(days)) delete x.sessions;
    const y: Outage[] = [{ kind: "site", start: at(YESTERDAY, "00:00"), end: at(YESTERDAY, "23:59") }];
    const c = diagnoseDrop(input(days, { outages: y }));
    assert.equal(c?.key, "clicks");
    assert.notEqual(c?.likely?.id, "tracking");
  });

  test("tracking: a GA4 data-flow incident takes the lead", () => {
    const outages: Outage[] = [{ kind: "ga4", start: at(YESTERDAY, "11:00"), end: at(YESTERDAY, "21:00") }];
    const d = diagnoseDrop(input(history(lastDay({ visits: 0.55, unpaid: 0.55 })), { outages }));
    assert.equal(d?.likely?.tracking, "ga4");
    assert.match(plain(d.likely.evidence), /^Przez 10 godz\. \(04\.11, 11:00–21:00\) Analytics nie widział nikogo na stronie/);
  });

  test("shops: lower conversion while traffic holds", () => {
    const d = diagnoseDrop(input(history(lastDay({ cr: 0.55 }), true), { shop: true }));
    assert.equal(d?.key, "sales");
    assert.equal(d.likely?.id, "cr");
    assert.equal(
      plain(d.likely?.evidence),
      "Ruch podobny jak zwykle (0%), ale zamówieniem kończyło się tylko 2,75% wizyt zamiast zwykłych 5,00% (−45%) - to wskazuje na stronę, ofertę albo ceny."
    );
    assert.equal(d.headline, "Wczoraj sprzedaż była o 45% niższa niż zwykle w środy");
  });

  test("shops: orders almost gone while traffic holds reads as the cart or the purchase tag", () => {
    const d = diagnoseDrop(input(history(lastDay({ cr: 0.1 }), true), { shop: true }));
    assert.equal(d?.likely?.id, "tracking");
    assert.equal(d.likely?.tracking, "orders");
    assert.equal(d.also[0]?.id, "cr");
  });

  test("shops: smaller baskets", () => {
    const d = diagnoseDrop(input(history(lastDay({ aov: 0.6 }), true), { shop: true }));
    assert.equal(d?.likely?.id, "aov");
    assert.equal(plain(d.likely?.evidence), "Średnie zamówienie to 120 zł zamiast zwykłych ok. 200 zł (−40%), choć zamówień tyle co zwykle (0%).");
  });

  test("shops: the cart guard and the shop feed count for sales, by source", () => {
    const outages: Outage[] = [{ kind: "shop-feed", start: at(YESTERDAY, "12:00"), end: at(YESTERDAY, "23:30") }];
    const days = history(lastDay({ cr: 0.5 }), true);
    const fromShop = diagnoseDrop(input(days, { shop: true, outages, salesSource: "shop" }));
    assert.equal(fromShop?.likely?.tracking, "shop-feed");
    // GA4 counts the orders: the feed doesn't matter.
    const fromGa4 = diagnoseDrop(input(days, { shop: true, outages, salesSource: "ga4" }));
    assert.equal(fromGa4?.likely?.id, "cr");
  });
});

describe("ties, missing data, honesty", () => {
  test("equal scores fall back to the fixed order (spend before CPM)", () => {
    // Spend -20% and CPM +25% take the same 20% off the clicks each.
    const d = diagnoseDrop(input(history(lastDay({ spend: 0.8, cpm: 1.25 }))));
    assert.ok(d?.likely);
    assert.equal(d.likely.id, "spend");
    assert.equal(d.also[0]?.id, "cpm");
    assert.equal(d.likely.score, d.also[0].score);
  });

  test("several small causes: no 'Najpewniej', said honestly, the parts listed", () => {
    const d = diagnoseDrop(input(history(lastDay({ spend: 0.84, cpm: 1.16, ctr: 0.84 }))));
    assert.ok(d);
    assert.equal(d.likely, null);
    assert.equal(d.unclear, "Nie widać jednej przyczyny - złożyło się kilka mniejszych zmian naraz.");
    assert.deepEqual(
      d.also.map((c) => c.id),
      ["spend", "ctr", "cpm"]
    );
    for (const c of d.also) {
      assert.ok(c.score >= ALSO_MIN && c.score < LIKELY_MIN);
    }
  });

  test("nothing explains it: says so and lists what was ruled out", () => {
    // Only GA4, no ads: the chain is empty; the guards watched and saw nothing.
    const days = history(lastDay({ unpaid: 0.4, visits: 0.4 }));
    for (const x of Object.values(days)) {
      delete x.spend;
      delete x.impressions;
      delete x.clicks;
      delete x.reach;
      delete x.freqImpressions;
    }
    const d = diagnoseDrop(input(days, { watched: { site: true, flow: true } }));
    assert.ok(d);
    assert.equal(d.likely, null);
    assert.deepEqual(d.also, []);
    assert.match(d.unclear ?? "", /^Nie widać jednej przyczyny - nic z tego, co sprawdzamy/);
    assert.deepEqual(d.ruledOut, ["strona działała", "pomiar bez przerw"]);
    assert.ok(d.unchecked.includes("reklamy - za mało danych do porównania"));
  });

  test("and with nothing to check at all, it says the data is missing", () => {
    const days = history(lastDay({ unpaid: 0.4, visits: 0.4 }));
    for (const x of Object.values(days)) {
      delete x.spend;
      delete x.impressions;
      delete x.clicks;
    }
    const d = diagnoseDrop(input(days));
    assert.equal(d?.unclear, "Nie widać jednej przyczyny - brakuje danych, żeby to rozstrzygnąć.");
  });

  test("the key's own data still arriving: that's the story, nothing else is claimed", () => {
    const d = diagnoseDrop(input(history(lastDay({ spend: 0.5 })), { incomplete: { ga4: true } }));
    assert.equal(d?.likely?.id, "tracking");
    assert.equal(d.likely?.tracking, "incomplete");
    // Named, so the overview can tell it is the gap the health notice shows.
    assert.equal(d.likely?.source, "ga4");
    assert.match(plain(d.likely?.evidence), /^Dane z Analytics nie odświeżyły się od północy/);
    assert.deepEqual(d.also, []);
    assert.deepEqual(d.ruledOut, []);
  });

  test("ad data still arriving: the ad causes are not judged on half a day", () => {
    const d = diagnoseDrop(input(history(lastDay({ spend: 0.5 })), { incomplete: { ads: true } }));
    assert.ok(d);
    assert.ok(!d.also.concat(d.likely ?? []).some((c) => ["spend", "cpm", "ctr", "fatigue", "mix"].includes(c.id)));
    assert.ok(d.unchecked.includes("reklamy - dane za wczoraj jeszcze spływają"));
  });

  test("engagement clients never read a sales word, even with sales rows around", () => {
    const days = history(lastDay({ cr: 0.3, spend: 0.5 }), true);
    const d = diagnoseDrop(input(days, { shop: false }));
    assert.ok(d);
    assert.ok(["sessions", "clicks"].includes(d.key));
    assert.ok(!d.also.concat(d.likely ?? []).some((c) => c.id === "cr" || c.id === "aov"));
    assert.doesNotMatch(allText(d), /sprzeda|zamówie|koszyk|ROAS|przych/i);
  });

  test("3-day wording", () => {
    const d = diagnoseDrop(input(history(last3({ spend: 0.5 }))));
    assert.equal(d?.window, "3days");
    assert.equal(d.windowLabel, "ostatnie 3 dni");
    assert.equal(d.headline, "W ostatnich 3 dniach wizyt na stronie było o 33% mniej niż zwykle w te dni tygodnia");
    assert.match(plain(d.likely?.evidence), /a zwykle w te dni ok\. 3 000 zł/);
  });

  test("ruled-out factors never read as a level", () => {
    // CTR -6%, spend +40%: neither is the cause; the words say which way.
    const d = diagnoseDrop(input(history(lastDay({ spend: 1.4, cpm: 2.4, ctr: 0.94 }))));
    assert.equal(d?.likely?.id, "cpm");
    assert.ok(d.ruledOut.includes("klikalność w normie (−6%)"), d.ruledOut.join(" | "));
    assert.ok(d.ruledOut.includes("wydatki na reklamy wyższe niż zwykle (+40%)"), d.ruledOut.join(" | "));
    assert.ok(!d.ruledOut.some((r) => /\s[+−]?\d+%$/.test(r)));
  });

  test("signed percentages use a real minus", () => {
    assert.equal(signedPct(-0.424), "−42%");
    assert.equal(signedPct(0.18), "+18%");
    assert.equal(signedPct(0.001), "0%");
  });
});

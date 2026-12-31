import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { EVENTS, addDays, occurrence } from "./events.ts";
import {
  computeYearAgo,
  signedPct,
  spanOf,
  yearAgoDays,
  yearAgoWindow,
  type PrimaryKind,
  type YearAgoDay,
  type YearAgoInputs,
  type YearAgoWindow,
} from "./year-ago.ts";

// Last year's edition of an occasion (the windows take the past one).
const occ = (id: string, year: number) => occurrence(EVENTS.find((e) => e.id === id)!, year - 1);

/** Every day from start to end, figures from `f`. */
function daysOf(start: string, end: string, f: (date: string) => Partial<YearAgoDay>): YearAgoDay[] {
  const out: YearAgoDay[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push({ date: d, primary: 100, spend: 10_000, clicks: 20, ...f(d) });
  return out;
}

describe("window", () => {
  test("last year's Valentine's: campaign start to the day itself, eight weeks before as baseline", () => {
    assert.deepEqual(yearAgoWindow(occ("walentynki", 2027)), {
      year: 2026,
      baselineStart: "2025-12-10",
      windowStart: "2026-02-04",
      windowEnd: "2026-02-14",
    });
  });

  test("long occasions are capped at four weeks", () => {
    const w = yearAgoWindow(occ("sezon-remontowy-wiosna", 2027))!;
    assert.equal(w.windowStart, "2026-02-19");
    assert.equal(w.windowEnd, "2026-03-18");
  });

  test("span covers every window", () => {
    const a = yearAgoWindow(occ("walentynki", 2027))!;
    const b = yearAgoWindow(occ("dzien-kobiet", 2027))!;
    assert.deepEqual(spanOf([b, a]), { start: a.baselineStart, end: b.windowEnd });
    assert.equal(spanOf([]), null);
  });
});

describe("computeYearAgo", () => {
  const win: YearAgoWindow = yearAgoWindow(occ("walentynki", 2027))!;

  test("lift, best day, spend and CPC against a usual day", () => {
    const days = daysOf(win.baselineStart, win.windowEnd, (d) =>
      d >= win.windowStart
        ? { primary: d === "2026-02-10" ? 300 : 140, spend: 12_000, clicks: 20 }
        : {}
    );
    const r = computeYearAgo(win, days, "sales")!;
    assert.equal(r.year, 2026);
    assert.equal(r.bestDay?.date, "2026-02-10");
    assert.equal(r.bestDay?.value, 300);
    // (10 × 140 + 300) / 11 = 154.5 against 100
    assert.equal(r.liftPct, 55);
    assert.equal(r.spendPct, 20);
    assert.equal(r.cpcPct, 20);
  });

  test("no data last year: nothing to show", () => {
    assert.equal(computeYearAgo(win, [], "sessions"), null);
    const half = daysOf(win.windowStart, "2026-02-08", () => ({}));
    assert.equal(computeYearAgo(win, half, "sessions"), null);
  });

  test("thin baseline: best day without a percentage", () => {
    const days = daysOf("2026-01-25", win.windowEnd, () => ({}));
    const r = computeYearAgo(win, days, "clicks")!;
    assert.equal(r.liftPct, null);
    assert.equal(r.spendPct, null);
    assert.ok(r.bestDay);
  });

  test("few clicks: no CPC", () => {
    const days = daysOf(win.baselineStart, win.windowEnd, () => ({ clicks: 1 }));
    assert.equal(computeYearAgo(win, days, "sales")!.cpcPct, null);
  });

  test("a median baseline shrugs off one huge day", () => {
    const days = daysOf(win.baselineStart, win.windowEnd, (d) => (d === "2025-12-20" ? { primary: 50_000 } : {}));
    assert.equal(computeYearAgo(win, days, "sales")!.liftPct, 0);
  });
});

test("signed percentages", () => {
  assert.equal(signedPct(38), "+38%");
  assert.equal(signedPct(-12), "−12%");
  assert.equal(signedPct(2), "bez zmian");
});

describe("yearAgoDays", () => {
  const start = "2026-01-30";
  const end = "2026-02-05";
  const base = (over: Partial<YearAgoInputs>): YearAgoInputs => ({ start, end, isShop: true, ads: [], ga4: [], shop: [], ...over });

  test("every day of the span; ads summed over platforms; rows outside the span left out", () => {
    const r = yearAgoDays(
      base({
        isShop: false,
        ads: [
          { date: "2026-01-29", spend: 999, clicks: 99 },
          { date: "2026-01-30", spend: 1_000, clicks: 10 },
          { date: "2026-01-30", spend: 500, clicks: 5 },
          { date: "2026-02-05", spend: 200, clicks: 2 },
        ],
        ga4: [
          { date: "2026-01-31", sessions: 40, revenue: 0 },
          { date: "2026-02-06", sessions: 999, revenue: 0 },
        ],
      })
    );
    assert.equal(r.kind, "sessions");
    assert.deepEqual(
      r.days.map((d) => d.date),
      ["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05"]
    );
    assert.deepEqual(r.days[0], { date: "2026-01-30", primary: 0, spend: 1_500, clicks: 15 });
    assert.deepEqual(r.days[1], { date: "2026-01-31", primary: 40, spend: 0, clicks: 0 });
    assert.deepEqual(r.days[6], { date: "2026-02-05", primary: 0, spend: 200, clicks: 2 });
  });

  test("a shop: its own sales first (a reported zero day still counts as the feed), then GA4 revenue, then visits", () => {
    const ga4 = [{ date: "2026-02-01", sessions: 30, revenue: 7_000 }];
    const own = yearAgoDays(base({ ga4, shop: [{ date: "2026-02-02", revenue: 0 }, { date: "2026-02-03", revenue: 5_000 }] }));
    assert.equal(own.kind, "sales");
    assert.deepEqual(own.days.map((d) => d.primary), [0, 0, 0, 0, 5_000, 0, 0]);

    const fromGa4 = yearAgoDays(base({ ga4 }));
    assert.equal(fromGa4.kind, "sales");
    assert.deepEqual(fromGa4.days.map((d) => d.primary), [0, 0, 7_000, 0, 0, 0, 0]);

    const visits = yearAgoDays(base({ ga4: [{ date: "2026-02-01", sessions: 30, revenue: 0 }] }));
    assert.equal(visits.kind, "sessions");
    assert.equal(visits.days[2].primary, 30);
  });

  test("an engagement client never gets sales, even with revenue in GA4; no visits = ad clicks", () => {
    const r = yearAgoDays(base({ isShop: false, ga4: [{ date: "2026-02-01", sessions: 0, revenue: 9_000 }], ads: [{ date: "2026-02-01", spend: 100, clicks: 3 }] }));
    assert.equal(r.kind, "clicks");
    assert.equal(r.days[2].primary, 3);
  });

  // The loader used to take these numbers from the overview's trend (one
  // point per day: ad sums over every platform, GA4 daily-total sums); the
  // same inputs must give the same days.
  test("same days as the overview-trend mapping it replaced", () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    const dates: string[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
    for (let round = 0; round < 40; round++) {
      const isShop = rnd(2) === 0;
      const ads = dates.flatMap((date) =>
        ["meta_ads", "google_ads", "tiktok_ads"].slice(0, rnd(4)).map(() => ({ date, spend: rnd(5_000), clicks: rnd(50) }))
      );
      const ga4 = dates.flatMap((date) => (rnd(3) === 0 ? [] : [{ date, sessions: rnd(3) ? rnd(200) : 0, revenue: rnd(3) ? 0 : rnd(9_000) }]));
      const shop = rnd(2) ? [] : dates.filter(() => rnd(2) === 0).map((date) => ({ date, revenue: rnd(8_000) }));

      // The old path: the overview's trend, then the loader's own mapping.
      const trend = dates.map((date) => ({
        date,
        spendMinorUnits: ads.filter((a) => a.date === date).reduce((s, a) => s + a.spend, 0),
        clicks: ads.filter((a) => a.date === date).reduce((s, a) => s + a.clicks, 0),
        sessions: ga4.filter((g) => g.date === date).reduce((s, g) => s + g.sessions, 0),
        revenueMinorUnits: ga4.filter((g) => g.date === date).reduce((s, g) => s + g.revenue, 0),
      }));
      const shopRevenue = new Map(shop.map((d) => [d.date, d.revenue]));
      const total = (pick: (t: (typeof trend)[number]) => number) => trend.reduce((s, t) => s + pick(t), 0);
      const kind: PrimaryKind = isShop
        ? shopRevenue.size > 0 || total((t) => t.revenueMinorUnits) > 0
          ? "sales"
          : "sessions"
        : total((t) => t.sessions) > 0
          ? "sessions"
          : "clicks";
      const days = trend.map((t) => ({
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

      assert.deepEqual(yearAgoDays({ start, end, isShop, ads, ga4, shop }), { kind, days });
    }
  });
});

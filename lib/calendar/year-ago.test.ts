import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { EVENTS, addDays, occurrence } from "./events.ts";
import {
  computeYearAgo,
  signedPct,
  spanOf,
  yearAgoWindow,
  type YearAgoDay,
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

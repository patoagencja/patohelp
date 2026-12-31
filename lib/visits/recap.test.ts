import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  MAX_ALERT_KEYS,
  MAX_TRACKED_CLIENTS,
  RECAP_STICKY_MS,
  VISITS_META_KEY,
  alertChanges,
  alertKey,
  alertSnapshot,
  buildRecap,
  calendarGapDays,
  clientVisitKey,
  dismissedEntry,
  parseVisitLog,
  plural,
  recapWindow,
  recordsSince,
  sumDays,
  visitWhen,
  visitedEntry,
  warsawDate,
  withVisitEntry,
  type RecapDay,
  type VisitEntry,
} from "./recap.ts";

const NBSP = "\u00a0";
const HOUR = 3_600_000;
const MIN = 60_000;
// Thursday 2026-12-31, 10:00 in Warsaw (09:00 UTC).
const NOW = Date.parse("2026-12-31T09:00:00Z");
const minutes = (ms: number) => Math.floor(ms / MIN);
/** An instant `days` calendar days before NOW at the given Warsaw hour (winter: UTC+1). */
const daysAgo = (days: number, warsawHour = 10) =>
  Date.parse(`2026-12-31T00:00:00Z`) - days * 24 * HOUR + (warsawHour - 1) * HOUR;

function day(date: string, f: Partial<RecapDay> = {}): RecapDay {
  return { date, spend: 0, clicks: 0, sessions: 0, orders: 0, revenue: 0, ...f };
}

describe("dates", () => {
  test("warsawDate uses the Warsaw calendar, not UTC", () => {
    // 23:30 UTC on the 30th is already the 31st in Warsaw.
    assert.equal(warsawDate(Date.parse("2026-12-30T23:30:00Z")), "2026-12-31");
    assert.equal(warsawDate(Date.parse("2026-07-01T21:59:00Z")), "2026-07-01");
    assert.equal(warsawDate(Date.parse("2026-07-01T22:01:00Z")), "2026-07-02");
  });

  test("calendarGapDays counts calendar days: Monday evening to Wednesday morning is 2", () => {
    const mondayEvening = Date.parse("2026-12-28T20:00:00Z"); // 21:00 Warsaw
    const wednesdayMorning = Date.parse("2026-12-30T06:00:00Z"); // 07:00 Warsaw
    assert.equal(calendarGapDays(mondayEvening, wednesdayMorning), 2);
    assert.equal(calendarGapDays(NOW, NOW + HOUR), 0);
  });

  test("visitWhen: przedwczoraj, a weekday within the week, a date beyond", () => {
    assert.equal(visitWhen("2026-12-29", "2026-12-31"), "przedwczoraj");
    assert.equal(visitWhen("2026-12-28", "2026-12-31"), "w poniedziałek");
    assert.equal(visitWhen("2026-12-29", "2027-01-02"), "we wtorek");
    assert.equal(visitWhen("2026-12-27", "2027-01-02"), "w niedzielę");
    assert.equal(visitWhen("2026-12-20", "2026-12-31"), `20${NBSP}grudnia`);
    assert.equal(visitWhen("2026-12-20", "2027-01-05"), `20${NBSP}grudnia 2026`);
  });
});

describe("visit log", () => {
  test("clientVisitKey: first 8 hex digits of the uuid", () => {
    assert.equal(clientVisitKey("A1B2C3D4-0000-4000-8000-000000000000"), "a1b2c3d4");
  });

  test("parseVisitLog keeps valid entries and drops anything malformed", () => {
    const log = parseVisitLog({
      other: "kept elsewhere",
      [VISITS_META_KEY]: {
        a1b2c3d4: { s: 29_000_000, a: "abc.def", p: 28_990_000, t: 29_000_000, b: "abc" },
        b1b2c3d4: { s: 29_000_000, p: 28_990_000 }, // p without t: no recap
        "not-a-key": { s: 29_000_000 },
        c1b2c3d4: { s: "yesterday" },
        d1b2c3d4: { s: 29_000_000, a: "<script>" },
      },
    });
    assert.deepEqual(log, {
      a1b2c3d4: { s: 29_000_000, a: "abc.def", p: 28_990_000, t: 29_000_000, b: "abc" },
      b1b2c3d4: { s: 29_000_000 },
      d1b2c3d4: { s: 29_000_000 },
    });
    assert.deepEqual(parseVisitLog(null), {});
    assert.deepEqual(parseVisitLog({ [VISITS_META_KEY]: [1, 2] }), {});
  });

  test("withVisitEntry evicts the least recently seen clients past the cap", () => {
    const keyOf = (i: number) => i.toString(16).padStart(8, "0");
    let log = {};
    for (let i = 0; i < MAX_TRACKED_CLIENTS; i++) {
      log = withVisitEntry(log, keyOf(i), { s: 1000 + i });
    }
    // Seen long ago, but it is the one being written: it stays.
    const next = withVisitEntry(log, "ffffffff", { s: 10 });
    assert.equal(Object.keys(next).length, MAX_TRACKED_CLIENTS);
    assert.ok("ffffffff" in next);
    assert.ok(!(keyOf(0) in next), "the oldest other entry goes");
    assert.ok(keyOf(MAX_TRACKED_CLIENTS - 1) in next);
  });
});

describe("size", () => {
  test("a full log stays small (it rides in the token and the cookie)", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `camp-${1_000_000 + i}-clicks`);
    let log = {};
    for (let i = 0; i < 30; i++) {
      const entry: VisitEntry = { s: 29_000_000 + i, a: alertSnapshot(ids), p: 28_990_000, t: 29_000_000, b: alertSnapshot(ids.slice(5)) };
      log = withVisitEntry(log, i.toString(16).padStart(8, "0"), entry);
    }
    assert.ok(JSON.stringify(log).length < 2600, `log is ${JSON.stringify(log).length} bytes`);
  });
});

describe("alerts", () => {
  test("a streak keeps its identity when its first day moves", () => {
    assert.equal(alertKey("streak-clicks-2026-12-20"), alertKey("streak-clicks-2026-12-23"));
    assert.notEqual(alertKey("streak-clicks-2026-12-20"), alertKey("streak-sessions-2026-12-20"));
    assert.match(alertKey("camp-123-cpc"), /^[0-9a-z]{1,7}$/);
  });

  test("alertSnapshot is order-independent, deduped and capped", () => {
    assert.equal(alertSnapshot(["a", "b", "a"]), alertSnapshot(["b", "a"]));
    const many = Array.from({ length: MAX_ALERT_KEYS + 5 }, (_, i) => `alert-${i}`);
    assert.equal(alertSnapshot(many).split(".").length, MAX_ALERT_KEYS);
    assert.equal(alertSnapshot([]), "");
  });

  test("alertChanges: opened are the alerts not in the snapshot, closed are the ones gone", () => {
    const snapshot = alertSnapshot(["client-clicks-down", "camp-1-cpc"]);
    const now = [
      { id: "client-clicks-down", title: "Mniej kliknięć" },
      { id: "budget-camp-2-today", title: "Skok wydatków" },
    ];
    const change = alertChanges(snapshot, now);
    assert.deepEqual(change.opened.map((a) => a.id), ["budget-camp-2-today"]);
    assert.equal(change.closed, 1);
    assert.deepEqual(alertChanges("", now).opened.length, 2);
    assert.equal(alertChanges(snapshot, []).closed, 2);
  });
});

describe("when a recap shows", () => {
  test("no entry: first visit, nothing to recap", () => {
    assert.equal(recapWindow(null, NOW), null);
  });

  test("yesterday's visit: no recap; two days ago: recap from that visit", () => {
    assert.equal(recapWindow({ s: minutes(daysAgo(1)) }, NOW), null);
    const due = recapWindow({ s: minutes(daysAgo(2, 21)), a: "x" }, NOW);
    assert.deepEqual(due, { fromMs: minutes(daysAgo(2, 21)) * MIN, snapshot: "x" });
    assert.equal(recapWindow({ s: minutes(daysAgo(2)) }, NOW)?.snapshot, null);
  });

  test("months away: no recap (the overview itself is the welcome back)", () => {
    assert.equal(recapWindow({ s: minutes(daysAgo(120)) }, NOW), null);
  });

  test("the recap stays through reloads in the same sitting, then lapses", () => {
    const shownAt = NOW - 2 * HOUR;
    const entry: VisitEntry = { s: minutes(NOW - 5 * MIN), p: minutes(daysAgo(3)), t: minutes(shownAt), b: "old" };
    assert.deepEqual(recapWindow(entry, NOW), { fromMs: minutes(daysAgo(3)) * MIN, snapshot: "old" });
    assert.equal(recapWindow(entry, shownAt + RECAP_STICKY_MS + MIN), null);
  });
});

describe("recording a visit", () => {
  test("first visit stores the time and the alerts", () => {
    assert.deepEqual(visitedEntry(null, NOW, "a.b"), { s: minutes(NOW), a: "a.b" });
    assert.deepEqual(visitedEntry(null, NOW, null), { s: minutes(NOW) });
  });

  test("a revisit within the hour with the same alerts writes nothing", () => {
    const entry = { s: minutes(NOW - 20 * MIN), a: "a.b" };
    assert.equal(visitedEntry(entry, NOW, "a.b"), null);
    assert.equal(visitedEntry(entry, NOW, null), null, "an unknown scan changes nothing");
    assert.deepEqual(visitedEntry(entry, NOW, "a"), { s: minutes(NOW), a: "a" });
    assert.deepEqual(visitedEntry(entry, NOW + HOUR, "a.b"), { s: minutes(NOW + HOUR), a: "a.b" });
  });

  test("after a 2+ day gap the recap is remembered with the earlier visit's alerts", () => {
    const entry = { s: minutes(daysAgo(3)), a: "old" };
    const next = visitedEntry(entry, NOW, "new");
    assert.deepEqual(next, { s: minutes(NOW), a: "new", p: minutes(daysAgo(3)), t: minutes(NOW), b: "old" });
    // The next render (a reload) still shows the same recap.
    assert.deepEqual(recapWindow(next, NOW + 5 * MIN), { fromMs: minutes(daysAgo(3)) * MIN, snapshot: "old" });
  });

  test("a showing recap survives revisits, and is cleared once it lapses", () => {
    const showing: VisitEntry = { s: minutes(NOW - 2 * HOUR), a: "x", p: minutes(daysAgo(3)), t: minutes(NOW - 2 * HOUR), b: "old" };
    assert.deepEqual(visitedEntry(showing, NOW, "y"), { s: minutes(NOW), a: "y", p: showing.p, t: showing.t, b: "old" });
    const later = NOW - 2 * HOUR + RECAP_STICKY_MS + MIN;
    assert.deepEqual(visitedEntry(showing, later, "x"), { s: minutes(later), a: "x" });
  });

  test("OK clears the recap and counts as a visit", () => {
    const showing: VisitEntry = { s: minutes(NOW), a: "x", p: minutes(daysAgo(3)), t: minutes(NOW), b: "old" };
    const ok = dismissedEntry(showing, NOW + MIN, null);
    assert.deepEqual(ok, { s: minutes(NOW + MIN), a: "x" });
    assert.equal(recapWindow(ok, NOW + 2 * MIN), null);
    // ...and shows again only after the next 2+ day gap.
    assert.equal(recapWindow(ok, NOW + 30 * HOUR), null);
    assert.notEqual(recapWindow(ok, NOW + 48 * HOUR), null);
  });
});

describe("what the recap says", () => {
  const days = [
    day("2026-12-27", { spend: 99_900, clicks: 999, sessions: 999 }), // before the visit day
    day("2026-12-28", { spend: 120_000, clicks: 400, sessions: 700, orders: 3, revenue: 90_000 }),
    day("2026-12-29", { spend: 125_000, clicks: 440, sessions: 720, orders: 4, revenue: 110_050 }),
    day("2026-12-31", { spend: 100_000, clicks: 400, sessions: 680, orders: 2, revenue: 60_000 }),
  ];
  const base = {
    fromMs: daysAgo(3), // Monday 28.12
    nowMs: NOW,
    days,
    records: [] as { title: string; achievedOn: string | null }[],
    snapshot: null,
    alerts: null,
  };

  test("sumDays includes the visit day and today", () => {
    assert.deepEqual(sumDays(days, "2026-12-28", "2026-12-31"), {
      spend: 345_000,
      clicks: 1240,
      sessions: 2100,
      orders: 9,
      revenue: 260_050,
    });
  });

  test("engagement: spend, clicks and visits - never revenue", () => {
    const recap = buildRecap({ ...base, ecommerce: false });
    assert.ok(recap);
    assert.equal(recap.from, "2026-12-28");
    assert.equal(recap.to, "2026-12-31");
    assert.equal(recap.when, "w poniedziałek");
    assert.deepEqual(recap.facts, [
      { value: `3${NBSP}450${NBSP}zł`, label: "na reklamy" },
      { value: `1${NBSP}240`, label: "kliknięć" },
      { value: `2${NBSP}100`, label: "wizyt" },
    ]);
    assert.ok(!JSON.stringify(recap).includes("sprzeda"));
    assert.equal(recap.target, "range");
  });

  test("shop: orders and sales", () => {
    const recap = buildRecap({ ...base, ecommerce: true });
    assert.deepEqual(recap?.facts, [
      { value: "9", label: "zamówień" },
      { value: `2${NBSP}601${NBSP}zł`, label: "sprzedaży" },
    ]);
  });

  test("shop without tracked sales in the window falls back to the ad figures", () => {
    const noSales = days.map((d) => ({ ...d, orders: 0, revenue: 0 }));
    const recap = buildRecap({ ...base, ecommerce: true, days: noSales });
    assert.equal(recap?.facts[0].label, "na reklamy");
  });

  test("records reached since the visit day, newest headline first", () => {
    const records = [
      { title: "Najlepszy tydzień wizyt", achievedOn: "2026-12-29" },
      { title: "Najtańsze kliknięcie od 90 dni", achievedOn: "2026-12-31" },
      { title: "Najlepszy miesiąc kliknięć", achievedOn: "2026-11-30" },
      { title: "Bez daty", achievedOn: null },
    ];
    assert.equal(recordsSince(records, "2026-12-28", "2026-12-31").length, 2);
    const recap = buildRecap({ ...base, ecommerce: false, records });
    assert.deepEqual(recap?.record, { title: "Najlepszy tydzień wizyt", more: 1 });
  });

  test("alerts: new ones send the link to Alerty, closed ones read as good news", () => {
    const snapshot = alertSnapshot(["client-ctr-down", "camp-7-clicks"]);
    const alerts = [
      { id: "client-ctr-down", title: "Niższy CTR" },
      { id: "budget-account-today", title: "Skok wydatków" },
      { id: "client-sessions-down", title: "Mniej wizyt" },
    ];
    const recap = buildRecap({ ...base, ecommerce: false, snapshot, alerts });
    assert.deepEqual(recap?.alerts, [
      // Two of the three open now are new: the strip names the total too.
      { text: "2 nowe alerty", tone: "bad", of: 3 },
      { text: "1 zamknięty", tone: "good" },
    ]);
    assert.equal(recap?.target, "alerts");

    // All of them new: the count is the total, nothing to add.
    const fresh = buildRecap({ ...base, ecommerce: false, snapshot: "", alerts: alerts.slice(1) });
    assert.deepEqual(fresh?.alerts, [{ text: "2 nowe alerty", tone: "bad" }]);

    const calm = buildRecap({ ...base, ecommerce: false, snapshot, alerts: [] });
    assert.deepEqual(calm?.alerts, [{ text: "2 alerty zamknięte", tone: "good" }]);
    assert.equal(calm?.target, "range");

    const same = buildRecap({ ...base, ecommerce: false, snapshot: "", alerts: [] });
    assert.deepEqual(same?.alerts, [{ text: "bez nowych alertów", tone: "good" }]);
  });

  test("unknown alerts on either side: the recap says nothing about them", () => {
    assert.deepEqual(buildRecap({ ...base, ecommerce: false, snapshot: "", alerts: null })?.alerts, []);
    assert.deepEqual(buildRecap({ ...base, ecommerce: false, snapshot: null, alerts: [] })?.alerts, []);
  });

  test("nothing to tell: no recap at all", () => {
    assert.equal(buildRecap({ ...base, ecommerce: false, days: [], snapshot: "", alerts: [] }), null);
    assert.equal(buildRecap({ ...base, ecommerce: true, days: [] }), null);
  });

  test("plural forms", () => {
    assert.equal(plural(1, "a", "b", "c"), "a");
    assert.equal(plural(3, "a", "b", "c"), "b");
    assert.equal(plural(12, "a", "b", "c"), "c");
    assert.equal(plural(22, "a", "b", "c"), "b");
    assert.equal(plural(25, "a", "b", "c"), "c");
  });
});

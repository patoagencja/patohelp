import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { pickActions } from "./brief.ts";
import {
  MARK_KEEP_DAYS,
  MARK_TITLE_MAX,
  RECAP_MAX_ROWS,
  authorLabel,
  budgetMarkKey,
  calendarMarkKey,
  countMarked,
  displayNameOf,
  goalMarkKey,
  hiddenKeys,
  isMarkKey,
  markExpired,
  markSourceOf,
  mondayOf,
  newMark,
  parseMark,
  plural,
  rangeLabel,
  recapWindow,
  testMarkKey,
  warsawDay,
  weekRecap,
  whenLabel,
  withoutMarked,
  type ActionMark,
  type MarkAuthor,
} from "./marks.ts";

const OLA: MarkAuthor = { id: "u-ola", kind: "client", name: "Ola" };
const MAREK: MarkAuthor = { id: "u-marek", kind: "agency", name: "Marek" };
const LINK: MarkAuthor = { id: "u-link", kind: "link", name: null };

const GOAL = {
  id: "5f0c2a8e-1b7d-4c39-9a51-2d4e6f708192",
  metric: "clicks",
  target: 12000,
  startDate: "2026-12-01",
  endDate: "2027-01-15",
};

function mark(over: Partial<ActionMark> & { key: string }): ActionMark {
  return {
    status: "done",
    at: "2026-12-30T10:00:00.000Z",
    by: OLA,
    title: "Kampania Zima",
    tag: "Cel zagrożony",
    source: "goal",
    ...over,
  };
}

describe("stable keys", () => {
  test("a goal keeps its key while only the pace moves", () => {
    const a = goalMarkKey(GOAL);
    // The tile's daily numbers are not part of the input at all; the same
    // definition on another day gives the same key.
    assert.equal(goalMarkKey({ ...GOAL }), a);
    assert.equal(a, `goal:${GOAL.id}:clicks:12000:2026-12-01:2027-01-15`);
  });

  test("an edited goal is a new issue", () => {
    const a = goalMarkKey(GOAL);
    assert.notEqual(goalMarkKey({ ...GOAL, target: 15000 }), a);
    assert.notEqual(goalMarkKey({ ...GOAL, endDate: "2027-01-31" }), a);
    assert.notEqual(goalMarkKey({ ...GOAL, metric: "impressions" }), a);
    assert.notEqual(goalMarkKey({ ...GOAL, startDate: "2026-12-05" }), a);
  });

  test("a test proposal is the kind plus the ad", () => {
    assert.equal(testMarkKey({ kind: "cut", adId: "120208877001" }), "test:cut:120208877001");
    assert.notEqual(testMarkKey({ kind: "scale", adId: "120208877001" }), testMarkKey({ kind: "cut", adId: "120208877001" }));
    assert.notEqual(testMarkKey({ kind: "cut", adId: "120208877002" }), testMarkKey({ kind: "cut", adId: "120208877001" }));
  });

  test("the season budget row is one per day", () => {
    assert.equal(budgetMarkKey("2026-12-31"), "budget:2026-12-31");
    assert.notEqual(budgetMarkKey("2027-01-01"), budgetMarkKey("2026-12-31"));
  });

  test("odd characters are encoded, so a part never holds the separator", () => {
    const k = testMarkKey({ kind: "cut", adId: "demo:ad (1)*" });
    assert.equal(k, "test:cut:demo%3Aad%20%281%29%2A");
    assert.ok(isMarkKey(k));
    assert.equal(k.split(":").length, 3);
  });

  test("every builder's output passes the input check; junk does not", () => {
    for (const k of [goalMarkKey(GOAL), testMarkKey({ kind: "refresh", adId: "9" }), budgetMarkKey("2026-12-31")]) {
      assert.ok(isMarkKey(k), k);
    }
    for (const k of ["", "goal:", "alert:x", "goal:a b", "goal:<script>", "budget:2026/12/31", `test:${"9".repeat(300)}`, 42, null]) {
      assert.equal(isMarkKey(k), false, String(k));
    }
  });

  test("a calendar reminder is the occasion, its year and the milestone", () => {
    const k = calendarMarkKey({ occasionId: "dzien-matki", year: 2027, milestone: 28 });
    assert.equal(k, "calendar:dzien-matki:2027:28");
    assert.ok(isMarkKey(k));
    assert.equal(markSourceOf(k), "calendar");
    assert.notEqual(calendarMarkKey({ occasionId: "dzien-matki", year: 2027, milestone: 14 }), k);
    assert.notEqual(calendarMarkKey({ occasionId: "dzien-matki", year: 2028, milestone: 28 }), k);
    // A client's own event id (any text) still makes a valid key.
    assert.ok(isMarkKey(calendarMarkKey({ occasionId: "Targi: wiosna 2027", year: 2027, milestone: 7 })));
  });

  test("the source is read off the key", () => {
    assert.equal(markSourceOf(goalMarkKey(GOAL)), "goal");
    assert.equal(markSourceOf("test:cut:1"), "test");
    assert.equal(markSourceOf("budget:2026-12-31"), "budget");
    assert.equal(markSourceOf("nope:1"), null);
  });
});

describe("stored marks", () => {
  test("newMark trims and caps the words and takes the source from the key", () => {
    const m = newMark({
      key: "test:cut:1",
      status: "skipped",
      at: "2026-12-31T08:00:00.000Z",
      by: { ...OLA, name: "  Ola  " },
      title: `  ${"Słowo ".repeat(80)} `,
      tag: " Proponujemy wyłączyć ",
    });
    assert.ok(m);
    assert.equal(m.source, "test");
    assert.equal(m.tag, "Proponujemy wyłączyć");
    assert.equal(m.by.name, "Ola");
    assert.ok(m.title.length <= MARK_TITLE_MAX);
    assert.ok(m.title.endsWith("…"));
  });

  test("newMark refuses a bad key or an empty title", () => {
    const base = { status: "done" as const, at: "2026-12-31T08:00:00.000Z", by: OLA, tag: "" };
    assert.equal(newMark({ ...base, key: "alert:1", title: "x" }), null);
    assert.equal(newMark({ ...base, key: "test:cut:1", title: "   " }), null);
  });

  test("parseMark round-trips a written mark", () => {
    const m = mark({ key: goalMarkKey(GOAL) });
    assert.deepEqual(parseMark(JSON.parse(JSON.stringify(m))), m);
  });

  test("parseMark drops malformed payloads", () => {
    const ok = mark({ key: "test:cut:1", source: "test" });
    for (const bad of [
      null,
      "x",
      { ...ok, key: "x" },
      { ...ok, status: "maybe" },
      { ...ok, at: "yesterday" },
      { ...ok, title: 3 },
      { ...ok, by: null },
      { ...ok, by: { kind: "client" } },
    ]) {
      assert.equal(parseMark(bad), null, JSON.stringify(bad));
    }
  });

  test("parseMark tolerates an unknown author kind and a missing tag", () => {
    const m = parseMark({ ...mark({ key: "test:cut:1" }), tag: undefined, by: { id: "u1", kind: "robot" } });
    assert.ok(m);
    assert.equal(m.tag, "");
    assert.deepEqual(m.by, { id: "u1", kind: "client", name: null });
  });

  test("marks expire after the keep window", () => {
    const now = Date.parse("2026-12-31T12:00:00.000Z");
    assert.equal(markExpired({ at: "2026-12-01T12:00:00.000Z" }, now), false);
    const old = new Date(now - (MARK_KEEP_DAYS + 1) * 86_400_000).toISOString();
    assert.equal(markExpired({ at: old }, now), true);
  });
});

describe("hiding", () => {
  const goal = [{ key: "goal:a" }, { key: "goal:b" }];
  const test1 = [{ key: "test:cut:1" }, { key: "test:scale:2" }, { key: "test:refresh:3" }];
  const budget = [{ key: "budget:2026-12-31" }];

  test("done and skipped both hide", () => {
    const hidden = hiddenKeys([mark({ key: "goal:a" }), mark({ key: "test:cut:1", status: "skipped" })]);
    assert.deepEqual([...hidden].sort(), ["goal:a", "test:cut:1"]);
  });

  test("a marked action frees its slot for the next one", () => {
    const hidden = new Set(["goal:a", "test:cut:1"]);
    const picked = pickActions(withoutMarked({ goal, test: test1, budget }, hidden)).map((p) => p.item.key);
    assert.deepEqual(picked, ["goal:b", "test:scale:2", "budget:2026-12-31"]);
    // Without marks the same lists give the first of each kind.
    assert.deepEqual(
      pickActions(withoutMarked({ goal, test: test1, budget }, new Set())).map((p) => p.item.key),
      ["goal:a", "test:cut:1", "budget:2026-12-31"]
    );
  });

  test("a key that comes back on a later day stays hidden", () => {
    // Tomorrow's lists are built afresh; the goal keeps its key, the budget does not.
    const hidden = hiddenKeys([mark({ key: goalMarkKey(GOAL) }), mark({ key: budgetMarkKey("2026-12-30") })]);
    const tomorrow = { goal: [{ key: goalMarkKey(GOAL) }], budget: [{ key: budgetMarkKey("2026-12-31") }] };
    assert.deepEqual(
      pickActions(withoutMarked(tomorrow, hidden)).map((p) => p.item.key),
      ["budget:2026-12-31"]
    );
  });

  test("a done reminder hides its milestone only; the next one asks again", () => {
    const t28 = calendarMarkKey({ occasionId: "dzien-matki", year: 2027, milestone: 28 });
    const t14 = calendarMarkKey({ occasionId: "dzien-matki", year: 2027, milestone: 14 });
    const hidden = hiddenKeys([mark({ key: t28, source: "calendar" })], [{ key: t14 }]);
    assert.equal(hidden.has(t28), true);
    assert.equal(hidden.has(t14), false);
  });

  test("a skipped reminder hides the rest of that occasion's reminders for the year", () => {
    const key = (occasionId: string, year: number, milestone: number) => calendarMarkKey({ occasionId, year, milestone });
    const marks = [mark({ key: key("halloween", 2027, 14), status: "skipped", source: "calendar" })];
    const later = [
      { key: key("halloween", 2027, 7) },
      { key: key("halloween", 2027, 2) },
      { key: key("halloween", 2028, 14) },
      { key: key("black-friday", 2027, 42) },
    ];
    const hidden = hiddenKeys(marks, later);
    assert.deepEqual(
      later.map((c) => hidden.has(c.key)),
      [true, true, false, false]
    );
    // Skips of other kinds never hide reminders.
    const other = hiddenKeys([mark({ key: "goal:a", status: "skipped" })], later);
    assert.equal(later.some((c) => other.has(c.key)), false);
    // And the occasion's skip counts as handled on the day.
    assert.equal(countMarked({ calendar: later }, hidden), 2);
  });

  test("lists that are absent stay absent", () => {
    assert.deepEqual(withoutMarked({ goal }, new Set()), { goal });
  });

  test("countMarked counts only today's candidates", () => {
    const hidden = new Set(["goal:a", "test:cut:1", "goal:gone"]);
    assert.equal(countMarked({ goal, test: test1, budget }, hidden), 2);
  });
});

describe("who", () => {
  test("the profile name wins, else the address's first word", () => {
    assert.equal(displayNameOf("ola.nowak@example.com", { full_name: "Ola Nowak" }), "Ola Nowak");
    assert.equal(displayNameOf("ola.nowak@example.com", null), "Ola");
    assert.equal(displayNameOf("marek_k@example.com", {}), "Marek");
    assert.equal(displayNameOf("j.kowal@example.com", {}), "J.kowal");
    assert.equal(displayNameOf(null, null), null);
  });

  test("the recap names the viewer 'Ty', link accounts by their side", () => {
    assert.equal(authorLabel(OLA, "u-ola"), "Ty");
    assert.equal(authorLabel(OLA, "u-marek"), "Ola");
    assert.equal(authorLabel(MAREK, null), "Marek");
    assert.equal(authorLabel({ ...MAREK, name: null }, null), "agencja");
    assert.equal(authorLabel(LINK, "u-ola"), "klient");
    assert.equal(authorLabel({ ...LINK, name: "x" }, null), "klient");
    assert.equal(authorLabel(LINK, "u-link"), "Ty");
  });
});

describe("weeks in Europe/Warsaw", () => {
  test("warsawDay follows the Warsaw clock across midnight and DST", () => {
    // Winter: UTC+1.
    assert.equal(warsawDay(Date.parse("2026-12-27T22:59:00Z")), "2026-12-27");
    assert.equal(warsawDay(Date.parse("2026-12-27T23:00:00Z")), "2026-12-28");
    // Summer: UTC+2.
    assert.equal(warsawDay(Date.parse("2026-07-05T21:59:00Z")), "2026-07-05");
    assert.equal(warsawDay(Date.parse("2026-07-05T22:00:00Z")), "2026-07-06");
    // The spring-forward night (29.03.2026).
    assert.equal(warsawDay(Date.parse("2026-03-28T23:30:00Z")), "2026-03-29");
  });

  test("weeks start on Monday, across the year boundary too", () => {
    assert.equal(mondayOf("2026-12-28"), "2026-12-28");
    assert.equal(mondayOf("2026-12-31"), "2026-12-28");
    assert.equal(mondayOf("2027-01-03"), "2026-12-28");
    assert.equal(mondayOf("2027-01-04"), "2027-01-04");
  });

  test("Monday looks back at the whole previous week; other days at this week so far", () => {
    assert.deepEqual(recapWindow("2027-01-04"), { start: "2026-12-28", end: "2027-01-03", lastWeek: true });
    assert.deepEqual(recapWindow("2026-12-31"), { start: "2026-12-28", end: "2026-12-31", lastWeek: false });
    assert.deepEqual(recapWindow("2027-01-03"), { start: "2026-12-28", end: "2027-01-03", lastWeek: false });
  });

  test("labels", () => {
    assert.equal(whenLabel("2026-12-31", "2026-12-31"), "dziś");
    assert.equal(whenLabel("2026-12-30", "2026-12-31"), "wczoraj");
    assert.equal(whenLabel("2026-12-28", "2026-12-31"), "pon. 28.12");
    assert.equal(whenLabel("2027-01-03", "2027-01-05"), "niedz. 3.01");
    assert.equal(rangeLabel("2026-12-21", "2026-12-27"), "21–27.12");
    assert.equal(rangeLabel("2026-12-28", "2027-01-03"), "28.12–3.01");
    assert.equal(rangeLabel("2026-12-28", "2026-12-28"), "28.12");
    assert.equal(plural(1, "sprawa", "sprawy", "spraw"), "sprawa");
    assert.equal(plural(3, "sprawa", "sprawy", "spraw"), "sprawy");
    assert.equal(plural(12, "sprawa", "sprawy", "spraw"), "spraw");
    assert.equal(plural(22, "sprawa", "sprawy", "spraw"), "sprawy");
  });
});

describe("weekRecap", () => {
  const today = "2026-12-31"; // Thursday

  test("lists this week's done marks, newest first, skipped ones left out", () => {
    const r = weekRecap(
      [
        mark({ key: "goal:a", title: "Cel A", at: "2026-12-28T08:00:00.000Z" }),
        mark({ key: "test:cut:1", title: "Reklama B", at: "2026-12-31T09:00:00.000Z", by: MAREK, source: "test" }),
        mark({ key: "test:cut:2", title: "Pominięta", at: "2026-12-30T09:00:00.000Z", status: "skipped" }),
        mark({ key: "goal:old", title: "Zeszły tydzień", at: "2026-12-27T12:00:00.000Z" }),
      ],
      today,
      "u-ola"
    );
    assert.ok(r);
    assert.equal(r.title, "Co zrobiliśmy w tym tygodniu");
    assert.equal(r.range, "28–31.12");
    assert.equal(r.open, false);
    assert.deepEqual(
      r.rows.map((x) => [x.title, x.when, x.who]),
      [
        ["Reklama B", "dziś", "Marek"],
        ["Cel A", "pon. 28.12", "Ty"],
      ]
    );
    assert.equal(r.total, 2);
    assert.equal(r.more, 0);
  });

  test("the week boundary is Warsaw midnight, not UTC", () => {
    // Sunday 23:30 UTC is already Monday 00:30 in Warsaw: this week.
    const r = weekRecap([mark({ key: "goal:a", at: "2026-12-27T23:30:00.000Z" })], today, null);
    assert.equal(r?.rows[0]?.when, "pon. 28.12");
    // Sunday 22:30 UTC is still Sunday 23:30 in Warsaw: last week.
    assert.equal(weekRecap([mark({ key: "goal:a", at: "2026-12-27T22:30:00.000Z" })], today, null), null);
  });

  test("on Monday it opens on the previous week", () => {
    const r = weekRecap(
      [
        mark({ key: "goal:a", title: "Niedziela", at: "2027-01-03T12:00:00.000Z" }),
        mark({ key: "goal:b", title: "Dziś rano", at: "2027-01-04T07:00:00.000Z" }),
        mark({ key: "goal:c", title: "Dwa tygodnie temu", at: "2026-12-27T12:00:00.000Z" }),
      ],
      "2027-01-04",
      null
    );
    assert.ok(r);
    assert.equal(r.title, "Co zrobiliśmy w poprzednim tygodniu");
    assert.equal(r.range, "28.12–3.01");
    assert.equal(r.open, true);
    assert.deepEqual(r.rows.map((x) => x.title), ["Niedziela"]);
    assert.equal(r.rows[0]?.when, "wczoraj");
  });

  test("caps the rows and says how many more", () => {
    const many = Array.from({ length: RECAP_MAX_ROWS + 3 }, (_, i) =>
      mark({ key: `test:cut:${i}`, at: new Date(Date.parse("2026-12-29T08:00:00Z") + i * 60_000).toISOString() })
    );
    const r = weekRecap(many, today, null);
    assert.ok(r);
    assert.equal(r.rows.length, RECAP_MAX_ROWS);
    assert.equal(r.total, RECAP_MAX_ROWS + 3);
    assert.equal(r.more, 3);
    assert.equal(r.rows[0]?.key, `test:cut:${RECAP_MAX_ROWS + 2}`);
  });

  test("nothing done: no recap", () => {
    assert.equal(weekRecap([], today, null), null);
    assert.equal(weekRecap([mark({ key: "goal:a", status: "skipped" })], today, null), null);
  });
});

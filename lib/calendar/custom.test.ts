import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  CUSTOM_ID_PREFIX,
  HORIZON_DAYS,
  MAX_SPAN_DAYS,
  NAME_MAX,
  NOTE_MAX,
  SIZE_OPTIONS,
  customByOccurrenceId,
  customEventDef,
  customEventDefs,
  isIsoDate,
  normalizeUrl,
  rowToCustomEvent,
  validateCustomEvent,
  type CustomEvent,
  type CustomEventDraft,
} from "./custom.ts";
import { EVENTS, LEAD_TIMES, addDays, countdown, occurrence, upcoming } from "./events.ts";

const TODAY = "2027-01-10";

const draft = (over: Partial<CustomEventDraft> = {}): CustomEventDraft => ({
  name: "Targi Budownictwa Przykładowo",
  start: "2027-02-20",
  end: "2027-02-22",
  size: "srednie",
  note: "",
  url: "",
  ...over,
});

const ev = (over: Partial<CustomEvent> = {}): CustomEvent => ({
  id: "0b6f1d4e-2c55-4a51-9a39-3f3c1a7e9d10",
  name: "Dzień otwarty w salonie",
  start: "2027-03-13",
  end: "2027-03-13",
  size: "male",
  note: null,
  url: null,
  ...over,
});

describe("isIsoDate", () => {
  test("real days only", () => {
    assert.equal(isIsoDate("2027-02-28"), true);
    assert.equal(isIsoDate("2028-02-29"), true);
    assert.equal(isIsoDate("2027-02-29"), false);
    assert.equal(isIsoDate("2027-2-1"), false);
    assert.equal(isIsoDate("2027-13-01"), false);
    assert.equal(isIsoDate("1999-12-31"), false);
    assert.equal(isIsoDate(""), false);
    assert.equal(isIsoDate(null), false);
  });
});

describe("validateCustomEvent", () => {
  test("a valid range passes, trimmed", () => {
    const r = validateCustomEvent(draft({ name: "  Targi   Budownictwa  ", note: "  stoisko B12 \n hala 3 " }), TODAY);
    assert.ok(r.ok);
    assert.deepEqual(r.value, {
      name: "Targi Budownictwa",
      start: "2027-02-20",
      end: "2027-02-22",
      size: "srednie",
      note: "stoisko B12 \n hala 3",
      url: null,
    });
  });

  test("an empty end date makes a one-day event", () => {
    const r = validateCustomEvent(draft({ end: "" }), TODAY);
    assert.ok(r.ok);
    assert.equal(r.value.end, "2027-02-20");
    const n = validateCustomEvent(draft({ end: null }), TODAY);
    assert.ok(n.ok);
    assert.equal(n.value.end, "2027-02-20");
  });

  test("name is required and capped", () => {
    const empty = validateCustomEvent(draft({ name: "   " }), TODAY);
    assert.equal(empty.ok, false);
    assert.equal(!empty.ok && empty.field, "name");
    const long = validateCustomEvent(draft({ name: "x".repeat(NAME_MAX + 1) }), TODAY);
    assert.equal(!long.ok && long.field, "name");
    assert.ok(validateCustomEvent(draft({ name: "x".repeat(NAME_MAX) }), TODAY).ok);
  });

  test("dates: present, real, in order, not too long", () => {
    assert.equal((validateCustomEvent(draft({ start: "" }), TODAY) as { field?: string }).field, "start");
    assert.equal((validateCustomEvent(draft({ start: "2027-02-30" }), TODAY) as { field?: string }).field, "start");
    assert.equal((validateCustomEvent(draft({ end: "20.02.2027" }), TODAY) as { field?: string }).field, "end");
    const backwards = validateCustomEvent(draft({ start: "2027-02-22", end: "2027-02-20" }), TODAY);
    assert.equal(!backwards.ok && backwards.error, "Koniec nie może być przed początkiem.");
    const tooLong = validateCustomEvent(
      draft({ start: "2027-01-10", end: addDays("2027-01-10", MAX_SPAN_DAYS + 1) }),
      TODAY
    );
    assert.equal(!tooLong.ok && tooLong.field, "end");
    assert.ok(validateCustomEvent(draft({ start: "2027-01-10", end: addDays("2027-01-10", MAX_SPAN_DAYS) }), TODAY).ok);
  });

  test("past events are refused, running ones are fine", () => {
    const past = validateCustomEvent(draft({ start: "2027-01-05", end: "2027-01-09" }), TODAY);
    assert.equal(!past.ok && past.field, "end");
    const pastOneDay = validateCustomEvent(draft({ start: "2027-01-09", end: "" }), TODAY);
    assert.equal(!pastOneDay.ok && pastOneDay.field, "start");
    assert.ok(validateCustomEvent(draft({ start: "2027-01-05", end: "2027-01-10" }), TODAY).ok);
    assert.ok(validateCustomEvent(draft({ start: TODAY, end: "" }), TODAY).ok);
  });

  test("starts at most a year ahead (the calendar's horizon)", () => {
    const limit = addDays(TODAY, HORIZON_DAYS);
    assert.ok(validateCustomEvent(draft({ start: limit, end: "" }), TODAY).ok);
    const far = validateCustomEvent(draft({ start: addDays(limit, 1), end: "" }), TODAY);
    assert.equal(!far.ok && far.field, "start");
  });

  test("size must be one of the three", () => {
    for (const s of ["duze", "srednie", "male"]) assert.ok(validateCustomEvent(draft({ size: s }), TODAY).ok);
    const bad = validateCustomEvent(draft({ size: "ogromne" }), TODAY);
    assert.equal(!bad.ok && bad.field, "size");
  });

  test("note is optional and capped", () => {
    assert.equal((validateCustomEvent(draft({ note: "   " }), TODAY) as { value?: { note: unknown } }).value?.note, null);
    const long = validateCustomEvent(draft({ note: "x".repeat(NOTE_MAX + 1) }), TODAY);
    assert.equal(!long.ok && long.field, "note");
  });

  test("link is optional, http(s) only, gets a scheme when missing", () => {
    const r = validateCustomEvent(draft({ url: "przyklad.pl/targi-2027" }), TODAY);
    assert.ok(r.ok);
    assert.equal(r.value.url, "https://przyklad.pl/targi-2027");
    const bad = validateCustomEvent(draft({ url: "javascript:alert(1)" }), TODAY);
    assert.equal(!bad.ok && bad.field, "url");
  });
});

describe("normalizeUrl", () => {
  test("keeps http and https, refuses everything else", () => {
    assert.deepEqual(normalizeUrl(""), { ok: true, value: null });
    assert.deepEqual(normalizeUrl(null), { ok: true, value: null });
    assert.deepEqual(normalizeUrl("https://przyklad.pl"), { ok: true, value: "https://przyklad.pl/" });
    assert.deepEqual(normalizeUrl("http://przyklad.pl/a?b=1"), { ok: true, value: "http://przyklad.pl/a?b=1" });
    assert.equal(normalizeUrl("ftp://przyklad.pl").ok, false);
    assert.equal(normalizeUrl("data:text/html,hi").ok, false);
    assert.equal(normalizeUrl("JavaScript:alert(1)").ok, false);
    assert.equal(normalizeUrl("localhost").ok, false);
    assert.equal(normalizeUrl("przyklad pl").ok, false);
    assert.equal(normalizeUrl(`https://przyklad.pl/${"a".repeat(600)}`).ok, false);
  });
});

describe("rowToCustomEvent", () => {
  test("maps a database row", () => {
    assert.deepEqual(
      rowToCustomEvent({
        id: "abc",
        name: " Premiera kolekcji ",
        start_date: "2027-04-01",
        end_date: "2027-04-03",
        size: "duze",
        note: "",
        url: "https://przyklad.pl/kolekcja",
      }),
      {
        id: "abc",
        name: "Premiera kolekcji",
        start: "2027-04-01",
        end: "2027-04-03",
        size: "duze",
        note: null,
        url: "https://przyklad.pl/kolekcja",
      }
    );
  });

  test("drops malformed rows, softens odd values", () => {
    assert.equal(rowToCustomEvent(null), null);
    assert.equal(rowToCustomEvent({ id: "a", name: "", start_date: "2027-04-01", end_date: "2027-04-01" }), null);
    assert.equal(rowToCustomEvent({ id: "a", name: "X", start_date: "2027-04-02", end_date: "2027-04-01" }), null);
    assert.equal(rowToCustomEvent({ id: "a", name: "X", start_date: "kwiecień", end_date: "2027-04-01" }), null);
    const odd = rowToCustomEvent({ id: "a", name: "X", start_date: "2027-04-01", end_date: "2027-04-01", size: "?", url: "javascript:x" });
    assert.equal(odd?.size, "srednie");
    assert.equal(odd?.url, null);
  });
});

describe("adapter", () => {
  test("SIZE_OPTIONS weeks match the calendar's lead times", () => {
    for (const o of SIZE_OPTIONS) assert.equal(o.prepWeeks * 7, LEAD_TIMES[o.id].prep, o.id);
  });

  test("same phases as a built-in occasion of the same size", () => {
    const def = customEventDef(ev({ start: "2027-02-14", end: "2027-02-14", size: "srednie" }));
    const mine = occurrence(def, 2027);
    const valentines = occurrence(EVENTS.find((e) => e.id === "walentynki")!, 2027);
    assert.deepEqual(mine.phases, valentines.phases);
    assert.equal(mine.id, `${CUSTOM_ID_PREFIX}${ev().id}`);
    assert.equal(mine.branches[0], "wszystkie");
    assert.equal(mine.approximate, false);
    assert.equal(mine.deliveryCutoff, null);
  });

  test("a range lasts from its first to its last day", () => {
    const occ = occurrence(customEventDef(ev({ start: "2027-02-20", end: "2027-02-22", size: "duze" })), 2027);
    assert.equal(occ.start, "2027-02-20");
    assert.equal(occ.end, "2027-02-22");
    assert.equal(occ.phases[0].start, addDays("2027-02-20", -LEAD_TIMES.duze.prep));
    assert.equal(occ.phases[3].end, "2027-02-22");
  });

  test("appears once in upcoming, whatever the branch filter", () => {
    const list = upcoming(TODAY, ["jedzenie"], 365, [...EVENTS, ...customEventDefs([ev()])]);
    const mine = list.filter((o) => o.id.startsWith(CUSTOM_ID_PREFIX));
    assert.equal(mine.length, 1);
    assert.equal(mine[0].day, "2027-03-13");
    // Sorted among the built-in ones by start.
    const idx = list.indexOf(mine[0]);
    assert.ok(list.slice(0, idx).every((o) => o.start <= mine[0].start));
    assert.ok(list.slice(idx + 1).every((o) => o.start >= mine[0].start));
  });

  test("an event that started last year and still runs is shown", () => {
    const running = ev({ start: "2026-12-28", end: "2027-01-15" });
    const list = upcoming(TODAY, [], 365, customEventDefs([running]));
    assert.equal(list.length, 1);
    assert.deepEqual(countdown(list[0], TODAY), { state: "trwa", daysLeft: 5 });
  });

  test("never repeats in other years", () => {
    // Today in 2028: the 2027 event is over and must not come back as 2028's.
    assert.equal(upcoming("2028-01-10", [], 365, customEventDefs([ev()])).length, 0);
  });

  test("countdown runs through the phases like a built-in occasion", () => {
    const occ = upcoming(TODAY, [], 365, customEventDefs([ev({ start: "2027-01-18", end: "2027-01-18", size: "male" })]))[0];
    const cd = countdown(occ, TODAY);
    assert.equal(cd.state, "faza");
    assert.equal(cd.state === "faza" && cd.phase.key, "rozgrzewka");
    assert.equal(cd.state === "faza" && cd.daysToEvent, 8);
  });

  test("lookup by occurrence id", () => {
    const map = customByOccurrenceId([ev()]);
    assert.equal(map[`${CUSTOM_ID_PREFIX}${ev().id}`]?.name, "Dzień otwarty w salonie");
    assert.equal(map["walentynki"], undefined);
  });
});

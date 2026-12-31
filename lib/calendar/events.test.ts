import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  EVENTS,
  addDays,
  blackFriday,
  countdown,
  daysBetween,
  easter,
  inDays,
  matchesBranches,
  occurrence,
  parseBranches,
  rangeLabel,
  schoolYearEnd,
  upcoming,
  weekdayLabel,
} from "./events.ts";

const byId = (id: string) => {
  const def = EVENTS.find((e) => e.id === id);
  assert.ok(def, `missing event ${id}`);
  return def;
};

describe("movable dates", () => {
  test("Easter", () => {
    assert.equal(easter(2024), "2024-03-31");
    assert.equal(easter(2025), "2025-04-20");
    assert.equal(easter(2026), "2026-04-05");
    assert.equal(easter(2027), "2027-03-28");
    assert.equal(easter(2028), "2028-04-16");
  });

  test("Tłusty czwartek and Boże Ciało follow Easter", () => {
    assert.equal(byId("tlusty-czwartek").day(2027), "2027-02-04");
    assert.equal(byId("boze-cialo").day(2027), "2027-05-27");
    assert.equal(weekdayLabel(byId("tlusty-czwartek").day(2026)), "czwartek");
  });

  test("Black Friday", () => {
    assert.equal(blackFriday(2025), "2025-11-28");
    assert.equal(blackFriday(2026), "2026-11-27");
    assert.equal(blackFriday(2027), "2027-11-26");
  });

  test("end of the school year", () => {
    assert.equal(schoolYearEnd(2026), "2026-06-26");
    assert.equal(schoolYearEnd(2027), "2027-06-25");
  });

  test("date helpers cross months and years", () => {
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addDays("2027-03-01", -1), "2027-02-28");
    assert.equal(daysBetween("2026-12-31", "2027-02-14"), 45);
  });
});

describe("phases", () => {
  test("a big event: Black Week starts Monday, ends Cyber Monday", () => {
    const occ = occurrence(byId("black-friday"), 2027);
    assert.equal(occ.start, "2027-11-22");
    assert.equal(occ.end, "2027-11-29");
    assert.deepEqual(
      occ.phases.map((p) => [p.key, p.start, p.end]),
      [
        ["przygotowanie", "2027-10-11", "2027-10-31"],
        ["rozgrzewka", "2027-11-01", "2027-11-11"],
        ["start", "2027-11-12", "2027-11-18"],
        ["szczyt", "2027-11-19", "2027-11-29"],
      ]
    );
  });

  test("a medium event with a delivery cutoff", () => {
    const occ = occurrence(byId("walentynki"), 2027);
    assert.equal(occ.phases[0].start, "2027-01-17");
    assert.equal(occ.phases[3].start, "2027-02-09");
    assert.equal(occ.deliveryCutoff, "2027-02-11");
  });

  test("phases are contiguous for every event", () => {
    for (const def of EVENTS) {
      const occ = occurrence(def, 2027);
      for (let i = 1; i < occ.phases.length; i += 1) {
        assert.equal(addDays(occ.phases[i - 1].end, 1), occ.phases[i].start, def.id);
      }
      assert.equal(occ.phases[3].end, occ.end, def.id);
    }
  });
});

describe("branches", () => {
  test("nothing picked shows everything; 'wszystkie' always shows", () => {
    assert.equal(matchesBranches(["moda"], []), true);
    assert.equal(matchesBranches(["wszystkie"], ["jedzenie"]), true);
    assert.equal(matchesBranches(["moda"], ["jedzenie"]), false);
    assert.equal(matchesBranches(["moda", "dzieci"], ["dzieci"]), true);
  });

  test("parse drops unknown and repeated ids", () => {
    assert.deepEqual(parseBranches("moda,xyz,moda, dzieci"), ["moda", "dzieci"]);
    assert.deepEqual(parseBranches(["moda", "wszystkie"]), ["moda"]);
    assert.deepEqual(parseBranches(undefined), []);
  });
});

describe("upcoming", () => {
  const TODAY = "2026-12-31";

  test("running occasions first, nothing that is over, nothing past a year", () => {
    const list = upcoming(TODAY);
    assert.equal(list[0].id, "wyprzedaze");
    assert.equal(list[0].start, "2026-12-27");
    assert.ok(list.every((o) => o.end >= TODAY));
    assert.ok(list.every((o) => o.start <= "2027-12-31"));
    assert.ok(!list.some((o) => o.id === "swieta" && o.start === "2026-12-24"));
    assert.ok(list.some((o) => o.id === "swieta" && o.start === "2027-12-24"));
  });

  test("each occasion appears once a year", () => {
    const ids = upcoming(TODAY).map((o) => `${o.id}:${o.day.slice(0, 4)}`);
    assert.equal(new Set(ids).size, ids.length);
  });

  test("branch filter keeps the catch-all events", () => {
    const list = upcoming(TODAY, ["dom-budownictwo"]);
    assert.ok(list.some((o) => o.id === "wielkanoc"));
    assert.ok(list.some((o) => o.id === "sezon-remontowy-wiosna"));
    assert.ok(!list.some((o) => o.id === "walentynki"));
  });
});

describe("countdown", () => {
  const valentine = occurrence(byId("walentynki"), 2027);

  test("before the first phase", () => {
    const c = countdown(valentine, "2026-12-31");
    assert.equal(c.state, "wkrotce");
    if (c.state === "wkrotce") {
      assert.equal(c.daysToEvent, 45);
      assert.equal(c.next.key, "przygotowanie");
      assert.equal(c.daysToNext, 17);
    }
  });

  test("inside a phase", () => {
    const c = countdown(valentine, "2027-02-01");
    assert.equal(c.state, "faza");
    if (c.state === "faza") {
      assert.equal(c.phase.key, "rozgrzewka");
      assert.equal(c.next?.key, "start");
      assert.equal(c.daysToNext, 3);
    }
  });

  test("on the day", () => {
    assert.deepEqual(countdown(valentine, "2027-02-14"), { state: "trwa", daysLeft: 0 });
  });
});

describe("copy", () => {
  test("ranges", () => {
    assert.equal(rangeLabel("2027-02-14", "2027-02-14", "2027-01-01"), "14 lutego");
    assert.equal(rangeLabel("2027-05-01", "2027-05-03", "2027-01-01"), "1-3 maja");
    assert.equal(rangeLabel("2026-12-27", "2027-01-31", "2026-12-31"), "27 grudnia - 31 stycznia 2027");
    assert.equal(rangeLabel("2027-12-24", "2027-12-26", "2026-12-31"), "24-26 grudnia 2027");
  });

  test("relative days", () => {
    assert.equal(inDays(0), "dziś");
    assert.equal(inDays(1), "jutro");
    assert.equal(inDays(12), "za 12 dni");
  });
});

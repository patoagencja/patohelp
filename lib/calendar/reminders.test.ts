import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { customEventDefs } from "./custom.ts";
import { EVENTS, addDays, occurrence, upcoming, type Occurrence } from "./events.ts";
import {
  MILESTONES,
  activeReminders,
  milestonesFor,
  reminderId,
  reminderWindows,
  remindsAbout,
  untilLabel,
  upcomingReminders,
  type ReminderScope,
} from "./reminders.ts";

const occ = (id: string, year: number): Occurrence => {
  const def = EVENTS.find((e) => e.id === id);
  if (!def) throw new Error(`no event ${id}`);
  return occurrence(def, year);
};

const SHOP: ReminderScope = { shop: true, branches: [] };
const LEAD: ReminderScope = { shop: false, branches: [] };

/** Today's reminders over the real calendar (what Dziś computes). */
const today = (day: string, scope: ReminderScope = SHOP) => activeReminders(upcoming(day, [], 60), day, scope);

describe("milestones", () => {
  test("a big occasion gets all five, a medium one from T-28, a small one from T-14", () => {
    assert.deepEqual(milestonesFor(occ("black-friday", 2027)), [...MILESTONES]);
    assert.deepEqual(milestonesFor(occ("dzien-matki", 2027)), [28, 14, 7, 2]);
    assert.deepEqual(milestonesFor(occ("halloween", 2027)), [14, 7, 2]);
  });

  test("each window runs to the day before the next milestone, the last to the eve", () => {
    assert.deepEqual(reminderWindows(occ("dzien-matki", 2027)), [
      { milestone: 28, from: "2027-04-28", to: "2027-05-11" },
      { milestone: 14, from: "2027-05-12", to: "2027-05-18" },
      { milestone: 7, from: "2027-05-19", to: "2027-05-23" },
      { milestone: 2, from: "2027-05-24", to: "2027-05-25" },
    ]);
  });

  test("milestones count to the occasion's first day (Black Week starts on Monday)", () => {
    const bf = occ("black-friday", 2027);
    assert.equal(bf.start, "2027-11-22");
    assert.equal(reminderWindows(bf)[0].from, addDays("2027-11-22", -42));
  });

  test("windows never overlap and never reach the occasion", () => {
    for (const def of EVENTS) {
      for (const year of [2026, 2027, 2028]) {
        const o = occurrence(def, year);
        const ws = reminderWindows(o);
        for (let i = 0; i < ws.length; i++) {
          assert.ok(ws[i].from <= ws[i].to, `${o.id} ${year} T-${ws[i].milestone}`);
          assert.ok(ws[i].to < o.start, `${o.id} ${year}`);
          if (i > 0) assert.equal(ws[i].from, addDays(ws[i - 1].to, 1));
        }
      }
    }
  });
});

describe("keys", () => {
  test("one id per occasion, year and milestone", () => {
    assert.equal(reminderId(occ("dzien-matki", 2027), 28), "dzien-matki:2027:28");
    assert.notEqual(reminderId(occ("dzien-matki", 2028), 28), reminderId(occ("dzien-matki", 2027), 28));
  });

  test("the id stays the same on every day of a window, while the countdown moves", () => {
    const a = today("2027-04-28").find((r) => r.occasionId === "dzien-matki");
    const b = today("2027-05-03").find((r) => r.occasionId === "dzien-matki");
    assert.ok(a && b);
    assert.equal(a.id, b.id);
    assert.notEqual(a.title, b.title);
  });

  test("the next milestone is a new id", () => {
    const a = today("2027-05-11").find((r) => r.occasionId === "dzien-matki");
    const b = today("2027-05-12").find((r) => r.occasionId === "dzien-matki");
    assert.equal(a?.milestone, 28);
    assert.equal(b?.milestone, 14);
    assert.notEqual(a?.id, b?.id);
  });
});

describe("words", () => {
  test("T-28 before Dzień Matki for a shop", () => {
    const r = today("2027-04-28").find((x) => x.occasionId === "dzien-matki");
    assert.ok(r);
    assert.equal(r.title, "Dzień Matki za 4 tygodnie: zamów kreacje i zaplanuj ofertę");
    assert.equal(r.phase.key, "przygotowanie");
    assert.equal(r.detail, "Przygotowanie do 11 maja, potem rozgrzewka.");
  });

  test("the action follows the phase the occasion is in today, the delivery day comes with the sales start", () => {
    // Still the T-14 window, but the campaigns started on 16 May.
    const r = today("2027-05-17").find((x) => x.occasionId === "dzien-matki");
    assert.ok(r);
    assert.equal(r.milestone, 14);
    assert.equal(r.title, "Dzień Matki za 9 dni: uruchom kampanie sprzedażowe, budżet podnoś stopniowo");
    // The delivery day first: on a phone the line is cut after two lines.
    assert.equal(r.detail, "Ostatni dzień dostawy: ok. 23 maja. Start kampanii do 20 maja, potem szczyt.");
  });

  test("the eve: no delivery line once the last delivery day has passed", () => {
    const r = today("2027-05-25").find((x) => x.occasionId === "dzien-matki");
    assert.ok(r);
    assert.equal(r.title, "Dzień Matki jutro: bez dużych zmian w kampaniach, pilnuj budżetu");
    assert.equal(r.detail, "Szczyt trwa do 26 maja.");
  });

  test("engagement clients get no sales or delivery words", () => {
    const r = today("2027-11-15", LEAD).find((x) => x.occasionId === "black-friday");
    assert.ok(r);
    assert.equal(r.title, "Black Friday i Cyber Monday za tydzień: uruchom kampanie, budżet podnoś stopniowo");
    const prep = today("2027-10-11", LEAD).find((x) => x.occasionId === "black-friday");
    assert.equal(prep?.action, "zamów kreacje i ustal przekaz");
    const christmas = today("2027-12-16", LEAD).find((x) => x.occasionId === "swieta");
    assert.ok(christmas);
    assert.doesNotMatch(`${christmas.title} ${christmas.detail}`, /dostaw|sprzeda|ofert/);
  });

  test("approximate dates say so", () => {
    const r = today("2027-12-01").find((x) => x.occasionId === "dzien-darmowej-dostawy");
    assert.ok(r);
    assert.match(r.detail, /Termin do potwierdzenia\.$/);
  });

  test("countdown words", () => {
    assert.equal(untilLabel(1), "jutro");
    assert.equal(untilLabel(2), "za 2 dni");
    assert.equal(untilLabel(7), "za tydzień");
    assert.equal(untilLabel(14), "za 2 tygodnie");
    assert.equal(untilLabel(28), "za 4 tygodnie");
    assert.equal(untilLabel(35), "za 5 tygodni");
    assert.equal(untilLabel(42), "za 6 tygodni");
    assert.equal(untilLabel(25), "za 25 dni");
  });
});

describe("which occasions", () => {
  test("branches not known: a shop hears about everything, an engagement client only the occasions for everyone", () => {
    const walentynki = occ("walentynki", 2027);
    const wielkanoc = occ("wielkanoc", 2027);
    assert.equal(remindsAbout(walentynki, SHOP), true);
    assert.equal(remindsAbout(walentynki, LEAD), false);
    assert.equal(remindsAbout(wielkanoc, LEAD), true);
  });

  test("shop-only occasions never reach engagement clients, even 'for everyone' ones", () => {
    assert.equal(remindsAbout(occ("dzien-darmowej-dostawy", 2027), LEAD), false);
    assert.equal(remindsAbout(occ("dzien-darmowej-dostawy", 2027), SHOP), true);
    assert.equal(remindsAbout(occ("prime-day", 2027), { shop: false, branches: ["elektronika"] }), false);
  });

  test("picked branches narrow it down like the Kalendarz filter", () => {
    const home: ReminderScope = { shop: false, branches: ["dom-budownictwo"] };
    assert.equal(remindsAbout(occ("sezon-remontowy-wiosna", 2027), home), true);
    assert.equal(remindsAbout(occ("walentynki", 2027), home), false);
    assert.equal(remindsAbout(occ("black-friday", 2027), home), true);
    assert.equal(remindsAbout(occ("walentynki", 2027), { shop: true, branches: ["dom-budownictwo"] }), false);
  });

  test("Dziś: one reminder per occasion, soonest occasion first", () => {
    const list = today("2027-05-17");
    const ids = list.map((r) => r.occasionId);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(ids, ["dzien-matki", "boze-cialo", "dzien-dziecka"]);
  });

  test("nothing between the last reminder and the occasion, nor while it runs", () => {
    assert.equal(today("2027-05-26").find((r) => r.occasionId === "dzien-matki"), undefined);
    assert.equal(today("2027-04-27").find((r) => r.occasionId === "dzien-matki"), undefined);
  });
});

describe("the Monday e-mail", () => {
  test("the week ahead: what shows today, or starts showing later that week, counted from today", () => {
    const list = upcomingReminders(upcoming("2027-04-26", [], 60), "2027-04-26", SHOP);
    const dm = list.find((r) => r.occasionId === "dzien-matki");
    assert.ok(dm);
    // Starts showing on Wednesday 28 April, in its words: the preparation.
    assert.equal(dm.from, "2027-04-28");
    assert.equal(dm.phase.key, "przygotowanie");
    assert.equal(dm.daysToStart, 30);
    assert.equal(dm.title, "Dzień Matki za 30 dni: zamów kreacje i zaplanuj ofertę");
  });

  test("one per occasion: the earliest window in the week", () => {
    // T-7 runs 19-23 May, T-2 from 24 May: a week from 20 May sees both.
    const list = upcomingReminders(upcoming("2027-05-20", [], 60), "2027-05-20", SHOP);
    const dm = list.filter((r) => r.occasionId === "dzien-matki");
    assert.equal(dm.length, 1);
    assert.equal(dm[0].milestone, 7);
  });

  test("engagement clients in May get nothing (no occasion for everyone)", () => {
    assert.deepEqual(upcomingReminders(upcoming("2027-05-03", [], 60), "2027-05-03", LEAD), []);
  });
});

describe("the client's own events", () => {
  const own = customEventDefs([
    {
      id: "6a1f0c3e-2b4d-4e8f-9a10-3c5d7e9f1b2a",
      name: "Targi Budownictwa Przykładowo",
      start: "2027-02-24",
      end: "2027-02-27",
      size: "srednie",
      note: null,
      url: null,
    },
  ]);
  const withOwn = [...EVENTS, ...own];

  test("remind like any occasion, for engagement clients too", () => {
    const list = activeReminders(upcoming("2027-01-27", [], 60, withOwn), "2027-01-27", LEAD);
    const r = list.find((x) => x.occasionId.startsWith("wlasne-"));
    assert.ok(r);
    assert.equal(r.milestone, 28);
    assert.equal(r.id, "wlasne-6a1f0c3e-2b4d-4e8f-9a10-3c5d7e9f1b2a:2027:28");
    assert.equal(r.title, "Targi Budownictwa Przykładowo za 4 tygodnie: zamów kreacje i ustal przekaz");
  });

  test("and reach the Monday e-mail", () => {
    const list = upcomingReminders(upcoming("2027-02-08", [], 60, withOwn), "2027-02-08", LEAD);
    assert.ok(list.some((x) => x.occasion.name === "Targi Budownictwa Przykładowo"));
  });
});

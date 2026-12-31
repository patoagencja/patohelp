import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { customEventDef } from "./custom.ts";
import { EVENTS, occurrence, type Occurrence } from "./events.ts";
import {
  ADJUSTMENT_MAX_DAYS,
  PLAN_STEPS,
  adjustmentWindow,
  occasionKey,
  occasionPlanHref,
  promotionPlan,
  stepStates,
} from "./plan.ts";

const occ = (id: string, year: number): Occurrence => {
  const def = EVENTS.find((e) => e.id === id);
  if (!def) throw new Error(`no event ${id}`);
  return occurrence(def, year);
};

const SHOP_ONLY = new Set(PLAN_STEPS.filter((s) => !s.lead).map((s) => s.id));

describe("the shop plan", () => {
  test("Dzień Matki 2027: every step, dated from the phases, in the order they fall due", () => {
    const plan = promotionPlan(occ("dzien-matki", 2027), { shop: true });
    assert.deepEqual(
      plan.map((s) => [s.id, s.from, s.to]),
      [
        // Preparation 28 April - 11 May: the offer by its middle, creatives by its end.
        ["oferta", "2027-04-28", "2027-05-04"],
        ["kreacje", "2027-04-28", "2027-05-11"],
        // Four days before the sales start (16 May).
        ["merchant-center", "2027-05-06", "2027-05-12"],
        ["remarketing", "2027-05-12", "2027-05-15"],
        // Set the day before the week it covers.
        ["korekta-sezonowa", "2027-05-16", "2027-05-16"],
        ["budzet", "2027-05-16", "2027-05-20"],
        ["mail", "2027-05-16", "2027-05-21"],
        ["dostawa", "2027-05-16", "2027-05-23"],
        ["po-wydarzeniu", "2027-05-27", "2027-06-02"],
      ]
    );
    const dostawa = plan.find((s) => s.id === "dostawa");
    assert.equal(dostawa?.approximate, true);
  });

  test("a shop that ships: the seasonality adjustment covers the last week before the last delivery day", () => {
    const xmas = occ("swieta", 2027);
    assert.equal(xmas.deliveryCutoff, "2027-12-19");
    assert.deepEqual(adjustmentWindow(xmas, true), { start: "2027-12-14", end: "2027-12-19" });
    const step = promotionPlan(xmas, { shop: true }).find((s) => s.id === "korekta-sezonowa");
    assert.deepEqual(step?.covers, { start: "2027-12-14", end: "2027-12-19" });
    assert.equal(step?.to, "2027-12-13");
  });

  test("Black Friday: no delivery day, and the adjustment covers Friday to Cyber Monday, not the whole Black Week", () => {
    const bf = occ("black-friday", 2027);
    const plan = promotionPlan(bf, { shop: true });
    assert.equal(plan.some((s) => s.id === "dostawa"), false);
    assert.deepEqual(plan.find((s) => s.id === "korekta-sezonowa")?.covers, { start: "2027-11-26", end: "2027-11-29" });
  });

  test("a season of months gets no seasonality adjustment (Google: 1-7 days)", () => {
    const season = occ("sezon-remontowy-wiosna", 2027);
    assert.equal(adjustmentWindow(season, true), null);
    assert.equal(promotionPlan(season, { shop: true }).some((s) => s.id === "korekta-sezonowa"), false);
  });

  test("every occasion, every year: dates in order, adjustments of 1-7 days", () => {
    for (const def of EVENTS) {
      for (const year of [2026, 2027, 2028]) {
        const o = occurrence(def, year);
        for (const shop of [true, false]) {
          const plan = promotionPlan(o, { shop });
          assert.ok(plan.length >= 5, `${o.id} ${year}`);
          for (let i = 0; i < plan.length; i++) {
            const s = plan[i];
            assert.ok(s.from <= s.to, `${o.id} ${year} ${s.id}`);
            if (i > 0) assert.ok(plan[i - 1].to <= s.to, `${o.id} ${year} order`);
            if (s.covers) {
              const days = (Date.parse(s.covers.end) - Date.parse(s.covers.start)) / 86_400_000 + 1;
              assert.ok(days >= 1 && days <= ADJUSTMENT_MAX_DAYS, `${o.id} ${year} covers ${days}`);
              assert.ok(s.to < s.covers.start);
            }
          }
          assert.equal(plan.at(-1)?.id, "po-wydarzeniu");
        }
      }
    }
  });
});

describe("the engagement / lead plan", () => {
  test("shorter: no shop-only steps, its own words", () => {
    const plan = promotionPlan(occ("dzien-matki", 2027), { shop: false });
    assert.deepEqual(
      plan.map((s) => s.id),
      ["oferta", "kreacje", "remarketing", "budzet", "mail", "po-wydarzeniu"]
    );
    assert.equal(plan[0].title, "Przekaz i oferta");
    assert.equal(plan.at(-1)?.title, "Po wydarzeniu: remarketing");
  });

  test("never a shop-only step, nor sales words, for any occasion", () => {
    for (const def of EVENTS) {
      const plan = promotionPlan(occurrence(def, 2027), { shop: false });
      for (const s of plan) {
        assert.equal(SHOP_ONLY.has(s.id), false, `${def.id} ${s.id}`);
        assert.doesNotMatch(`${s.title} ${s.detail}`, /Merchant|dostaw|wyprzeda|nie kupili|sprzedaż/, `${def.id} ${s.id}`);
      }
    }
  });

  test("the shop-only steps are the ones the brief names", () => {
    assert.deepEqual([...SHOP_ONLY].sort(), ["dostawa", "korekta-sezonowa", "merchant-center"]);
  });
});

test("a client's own event gets the plan of its size, without a delivery day", () => {
  const def = customEventDef({
    id: "c0ffee00-0000-4000-8000-000000000001",
    name: "Urodziny sklepu",
    start: "2027-03-10",
    end: "2027-03-16",
    size: "duze",
    note: null,
    url: null,
  });
  const plan = promotionPlan(occurrence(def, 2027), { shop: true });
  assert.equal(plan[0].from, "2027-01-27"); // T-42
  assert.equal(plan.some((s) => s.id === "dostawa"), false);
  // A week of discounts: the adjustment covers the event's own seven days.
  assert.deepEqual(plan.find((s) => s.id === "korekta-sezonowa")?.covers, { start: "2027-03-10", end: "2027-03-16" });
});

describe("where each step stands", () => {
  test("past, now, the next one to start, later", () => {
    const plan = promotionPlan(occ("dzien-matki", 2027), { shop: true });
    const states = stepStates(plan, "2027-05-13");
    assert.deepEqual(
      plan.map((s, i) => `${s.id}:${states[i]}`),
      [
        "oferta:past",
        "kreacje:past",
        "merchant-center:past",
        "remarketing:now",
        "korekta-sezonowa:next",
        "budzet:later",
        "mail:later",
        "dostawa:later",
        "po-wydarzeniu:later",
      ]
    );
  });

  test("'next' is the step that starts soonest, not the first in the list", () => {
    const states = stepStates(
      [
        { from: "2027-05-10", to: "2027-05-12" },
        { from: "2027-05-05", to: "2027-05-20" },
        { from: "2027-05-07", to: "2027-05-25" },
      ],
      "2027-05-01"
    );
    assert.deepEqual(states, ["later", "next", "later"]);
  });

  test("all done after the occasion's last step", () => {
    const plan = promotionPlan(occ("dzien-matki", 2027), { shop: true });
    assert.ok(stepStates(plan, "2027-06-03").every((s) => s === "past"));
  });
});

test("occasion key: id and year; the link opens its plan on the Kalendarz", () => {
  assert.equal(occasionKey(occ("dzien-matki", 2027)), "dzien-matki-2027");
  assert.equal(
    occasionPlanHref("/sklep-przyklad", occ("dzien-matki", 2027)),
    "/sklep-przyklad/kalendarz?plan=dzien-matki-2027#okazja-dzien-matki-2027"
  );
});

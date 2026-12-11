import assert from "node:assert/strict";
import { test } from "node:test";

import { KALEIDO_PLAN, PLANS, type Plan } from "./plans.ts";

// Rules for whatever PLANS holds, so swapping the single plan for tiers
// can't ship a card the section would render wrong.

const wholeZloty = (minor: number) => Number.isInteger(minor) && minor % 100 === 0;

test("one to three plans with unique ids", () => {
  assert.ok(PLANS.length >= 1 && PLANS.length <= 3, "the section lays out 1-3 cards");
  assert.equal(new Set(PLANS.map((p) => p.id)).size, PLANS.length);
});

test("prices are whole złoty in grosze, the monthly fee positive", () => {
  for (const p of PLANS) {
    assert.ok(p.monthlyMinorUnits > 0 && wholeZloty(p.monthlyMinorUnits), `${p.id}: monthly`);
    assert.ok(p.setupMinorUnits >= 0 && wholeZloty(p.setupMinorUnits), `${p.id}: setup`);
    if (p.annualPrepayMinorUnits !== undefined) {
      assert.ok(wholeZloty(p.annualPrepayMinorUnits), `${p.id}: prepay`);
      // A prepay that isn't cheaper than 12 monthly fees is no offer.
      assert.ok(p.annualPrepayMinorUnits < 12 * p.monthlyMinorUnits, `${p.id}: prepay saves money`);
    }
    assert.ok(Number.isInteger(p.contractMonths) && p.contractMonths > 0, `${p.id}: contract`);
  }
});

test("every plan says what it includes", () => {
  for (const p of PLANS) {
    assert.ok(p.name.trim() && p.tagline.trim(), `${p.id}: name and tagline`);
    assert.ok(p.features.length > 0 && p.features.every((f) => f.trim().length > 0), `${p.id}: features`);
  }
});

test("tiers name their ad spend; one plan may cover any spend", () => {
  const several = PLANS.length > 1;
  for (const p of PLANS) {
    if (several) assert.ok(p.spendBand?.trim(), `${p.id}: a tier needs its spend band`);
  }
  assert.ok(PLANS.filter((p: Plan) => p.featured).length <= 1, "at most one featured plan");
});

test("today's offer: 3 000 zł setup, 500 zł a month for 12 months, 5 000 zł a year up front", () => {
  assert.equal(KALEIDO_PLAN.setupMinorUnits, 300_000);
  assert.equal(KALEIDO_PLAN.monthlyMinorUnits, 50_000);
  assert.equal(KALEIDO_PLAN.contractMonths, 12);
  assert.equal(KALEIDO_PLAN.annualPrepayMinorUnits, 500_000);
});

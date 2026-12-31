import assert from "node:assert/strict";
import { test } from "node:test";

import { readsTotals } from "./range-path.ts";

test("30 days and whole months read totals, weeks read rows", () => {
  assert.equal(readsTotals(30, true), true);
  assert.equal(readsTotals(28, true), true);
  assert.equal(readsTotals(31, true), true);
  assert.equal(readsTotals(14, true), false);
  assert.equal(readsTotals(7, true), false);
});

test("without migration 0043 every period reads rows", () => {
  assert.equal(readsTotals(365, false), false);
  assert.equal(readsTotals(30, false), false);
});

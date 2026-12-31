import assert from "node:assert/strict";
import { test } from "node:test";

import { ALERT_TICK_MS, rotateForTick } from "./run-order.ts";

test("every client exactly once, same relative order, a different start each tick", () => {
  const list = ["a", "b", "c", "d"];
  const starts = new Set<string>();
  for (let tick = 0; tick < 8; tick++) {
    const out = rotateForTick(list, tick * ALERT_TICK_MS + 123);
    assert.deepEqual([...out].sort(), list);
    // A rotation: the order wraps around, nothing is shuffled.
    const at = list.indexOf(out[0]);
    assert.deepEqual(out, [...list.slice(at), ...list.slice(0, at)]);
    starts.add(out[0]);
  }
  // Over as many ticks as clients, each client leads once.
  assert.equal(starts.size, list.length);
});

test("the same tick gives the same order", () => {
  const list = [1, 2, 3, 4, 5];
  assert.deepEqual(rotateForTick(list, 10 * ALERT_TICK_MS), rotateForTick(list, 10 * ALERT_TICK_MS + ALERT_TICK_MS - 1));
});

test("empty and single lists come back as they are (copies)", () => {
  assert.deepEqual(rotateForTick([], Date.now()), []);
  const one = ["x"];
  const out = rotateForTick(one, Date.now());
  assert.deepEqual(out, ["x"]);
  assert.notEqual(out, one);
});

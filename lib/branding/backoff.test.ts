import assert from "node:assert/strict";
import { test } from "node:test";

import { createBackoff } from "./backoff.ts";

test("a failed host is held off for the backoff, then tried again", () => {
  let t = 1_000;
  const b = createBackoff(5 * 60_000, () => t);
  const url = "https://logo.example.com/logo.png";
  assert.equal(b.blocked(url), false);
  b.note(url);
  assert.equal(b.blocked(url), true);
  t += 5 * 60_000 - 1;
  assert.equal(b.blocked(url), true);
  t += 1;
  assert.equal(b.blocked(url), false);
  // Another host is never affected.
  b.note(url);
  assert.equal(b.blocked("https://other.example.com/logo.png"), false);
});

test("an explicit retry clears the hold", () => {
  const b = createBackoff(60_000, () => 0);
  b.note("a");
  b.clear("a");
  assert.equal(b.blocked("a"), false);
});

test("the memory stays bounded, oldest out first", () => {
  const b = createBackoff(60_000, () => 0);
  for (let i = 0; i < 600; i++) b.note(`k${i}`);
  assert.equal(b.blocked("k0"), false);
  assert.equal(b.blocked("k99"), false);
  assert.equal(b.blocked("k100"), true);
  assert.equal(b.blocked("k599"), true);
});

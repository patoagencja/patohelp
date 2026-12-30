import assert from "node:assert/strict";
import { test } from "node:test";

import { CLIENT_NAME_MAX, validateClientName } from "./name.ts";

test("a name is trimmed and its inner spaces folded", () => {
  assert.deepEqual(validateClientName("  Orvello  "), { ok: true, name: "Orvello" });
  assert.deepEqual(validateClientName("Okna\t \nŁódź   Sp. z o.o."), { ok: true, name: "Okna Łódź Sp. z o.o." });
});

test("empty, blank or non-text names are refused", () => {
  for (const bad of ["", "   ", "\n\t", null, undefined, 42, {}]) {
    const r = validateClientName(bad);
    assert.equal(r.ok, false, String(bad));
  }
});

test("1 to 60 characters, counted as characters", () => {
  assert.deepEqual(validateClientName("X"), { ok: true, name: "X" });
  const sixty = "Ż".repeat(CLIENT_NAME_MAX);
  assert.deepEqual(validateClientName(sixty), { ok: true, name: sixty });
  const r = validateClientName("Ż".repeat(CLIENT_NAME_MAX + 1));
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /maksymalnie 60/);
  // Emoji count once, not as two UTF-16 units.
  assert.equal(validateClientName("🍕".repeat(CLIENT_NAME_MAX)).ok, true);
  // Trimming happens before the length check.
  assert.equal(validateClientName(`  ${"a".repeat(CLIENT_NAME_MAX)}  `).ok, true);
});

test("control characters are refused", () => {
  assert.equal(validateClientName("Sun\u0000ew").ok, false);
  assert.equal(validateClientName("Sun\u0007ew").ok, false);
});

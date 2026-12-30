import { test } from "node:test";
import assert from "node:assert/strict";

import { grantSteps, metaAssignSteps, regrantPhrase } from "./grant.ts";

test("each platform's steps carry the value to paste", () => {
  assert.ok(grantSteps("meta_ads", "1234567890").some((s) => s.includes("1234567890")));
  assert.ok(grantSteps("google_ads", "123-456-7890").some((s) => s.includes("123-456-7890")));
  assert.ok(grantSteps("ga4", "kaleido@proj.iam.gserviceaccount.com").some((s) => s.includes("kaleido@proj")));
});

test("steps still read when the agency hasn't configured the value", () => {
  for (const p of ["meta_ads", "google_ads", "ga4"] as const) {
    const steps = grantSteps(p, null);
    assert.ok(steps.length >= 3);
    assert.ok(steps.some((s) => s.includes("agencja jeszcze go nie ustawiła")));
  }
});

test("GA4 asks for the read-only role, Meta for the view-only permission", () => {
  assert.ok(grantSteps("ga4", "x@y.z").some((s) => s.includes("Czytelnik")));
  assert.ok(grantSteps("meta_ads", "1").some((s) => s.includes("Wyświetlanie wyników")));
});

test("the re-grant phrase names the value when known", () => {
  assert.equal(regrantPhrase("ga4", "x@y.z"), "dodajcie ponownie adres x@y.z jako Czytelnika");
  assert.match(regrantPhrase("meta_ads", "999"), /ID firmy: 999/);
  assert.match(regrantPhrase("google_ads", null), /kontem menedżera$/);
});

test("the agency's assign steps name the system user and the account", () => {
  const steps = metaAssignSteps("Kaleido API", "DRE Drzwi");
  assert.ok(steps.some((s) => s.includes("Kaleido API")));
  assert.ok(steps.some((s) => s.includes("„DRE Drzwi”")));
  assert.ok(metaAssignSteps(null, null).every((s) => typeof s === "string" && s.length > 0));
});

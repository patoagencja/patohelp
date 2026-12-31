import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ADS_SERVICE_ACCOUNT_ENV,
  GA4_SERVICE_ACCOUNT_ENV,
  parseServiceAccountKey,
  readServiceAccountKeyFrom,
} from "./service-account-key.ts";

// Fake values only: no real key material or addresses.
const key = (email: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "service_account",
    project_id: "example-project",
    client_email: email,
    private_key: "-----BEGIN PRIVATE KEY-----\\nAAAA\\n-----END PRIVATE KEY-----\\n",
    ...extra,
  });

test("a raw JSON key is read and its escaped newlines repaired", () => {
  const parsed = parseServiceAccountKey(`  ${key("reader@example-project.iam.gserviceaccount.com")}  `);
  assert.equal(parsed?.client_email, "reader@example-project.iam.gserviceaccount.com");
  assert.equal(parsed?.private_key, "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n");
  assert.equal(parsed?.project_id, "example-project");
});

test("a base64-encoded key is read the same way", () => {
  const b64 = Buffer.from(key("b64@example-project.iam.gserviceaccount.com")).toString("base64");
  assert.equal(parseServiceAccountKey(b64)?.client_email, "b64@example-project.iam.gserviceaccount.com");
});

test("empty, garbage or incomplete keys read as null", () => {
  assert.equal(parseServiceAccountKey(undefined), null);
  assert.equal(parseServiceAccountKey("   "), null);
  assert.equal(parseServiceAccountKey("{not json"), null);
  assert.equal(parseServiceAccountKey("bm90IGpzb24="), null); // base64 of "not json"
  assert.equal(parseServiceAccountKey(JSON.stringify({ client_email: "x@example.com" })), null);
  assert.equal(parseServiceAccountKey(JSON.stringify({ private_key: "k" })), null);
  assert.equal(parseServiceAccountKey(key("x@example.com", { project_id: 5 }))?.project_id, null);
});

test("GA4 prefers its own variable, then the shared one", () => {
  const own = key("ga4@new-project.iam.gserviceaccount.com");
  const shared = key("shared@old-project.iam.gserviceaccount.com");
  const both = readServiceAccountKeyFrom(
    { GA4_SERVICE_ACCOUNT_JSON: own, GOOGLE_SERVICE_ACCOUNT_JSON: shared },
    GA4_SERVICE_ACCOUNT_ENV
  );
  assert.equal(both.key?.client_email, "ga4@new-project.iam.gserviceaccount.com");
  assert.equal(both.envVar, "GA4_SERVICE_ACCOUNT_JSON");

  const sharedOnly = readServiceAccountKeyFrom({ GOOGLE_SERVICE_ACCOUNT_JSON: shared }, GA4_SERVICE_ACCOUNT_ENV);
  assert.equal(sharedOnly.key?.client_email, "shared@old-project.iam.gserviceaccount.com");
  assert.equal(sharedOnly.envVar, "GOOGLE_SERVICE_ACCOUNT_JSON");

  // An empty own variable counts as unset.
  const blank = readServiceAccountKeyFrom(
    { GA4_SERVICE_ACCOUNT_JSON: "  ", GOOGLE_SERVICE_ACCOUNT_JSON: shared },
    GA4_SERVICE_ACCOUNT_ENV
  );
  assert.equal(blank.envVar, "GOOGLE_SERVICE_ACCOUNT_JSON");
});

test("Ads prefers its own variable and never reads GA4's", () => {
  const ads = key("ads@token-project.iam.gserviceaccount.com");
  const ga4 = key("ga4@new-project.iam.gserviceaccount.com");
  const shared = key("shared@old-project.iam.gserviceaccount.com");
  const env = { GOOGLE_ADS_SERVICE_ACCOUNT_JSON: ads, GA4_SERVICE_ACCOUNT_JSON: ga4, GOOGLE_SERVICE_ACCOUNT_JSON: shared };
  assert.equal(readServiceAccountKeyFrom(env, ADS_SERVICE_ACCOUNT_ENV).key?.client_email, "ads@token-project.iam.gserviceaccount.com");
  assert.equal(
    readServiceAccountKeyFrom({ GA4_SERVICE_ACCOUNT_JSON: ga4 }, ADS_SERVICE_ACCOUNT_ENV).problem,
    "missing"
  );
  assert.equal(
    readServiceAccountKeyFrom({ GA4_SERVICE_ACCOUNT_JSON: ga4, GOOGLE_SERVICE_ACCOUNT_JSON: shared }, ADS_SERVICE_ACCOUNT_ENV).key
      ?.client_email,
    "shared@old-project.iam.gserviceaccount.com"
  );
});

test("a set but broken variable is reported, not skipped for the shared key", () => {
  const res = readServiceAccountKeyFrom(
    { GOOGLE_ADS_SERVICE_ACCOUNT_JSON: "{oops", GOOGLE_SERVICE_ACCOUNT_JSON: key("shared@example.com") },
    ADS_SERVICE_ACCOUNT_ENV
  );
  assert.equal(res.key, null);
  assert.equal(res.problem, "invalid");
  assert.equal(res.envVar, "GOOGLE_ADS_SERVICE_ACCOUNT_JSON");

  const none = readServiceAccountKeyFrom({}, ADS_SERVICE_ACCOUNT_ENV);
  assert.deepEqual(none, { key: null, envVar: null, problem: "missing" });
});

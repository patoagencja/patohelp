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

// --- client_id, GA4 delegation, token problems ---------------------------------

import { isServiceAccountMessage, isTokenError } from "./errors.ts";
import {
  ga4PropertyDeniedMessage,
  grantEmail,
  isGa4PropertyDenied,
  jwtOptions,
  readGa4Impersonation,
  serviceAccountTokenMessage,
  serviceAccountTokenProblem,
} from "./service-account-key.ts";

test("the numeric client_id is read for admin.google.com (string or number)", () => {
  assert.equal(parseServiceAccountKey(key("a@example.com", { client_id: "123456789012345678901" }))?.client_id, "123456789012345678901");
  assert.equal(parseServiceAccountKey(key("a@example.com", { client_id: 42 }))?.client_id, "42");
  assert.equal(parseServiceAccountKey(key("a@example.com", { client_id: "abc" }))?.client_id, null);
  assert.equal(parseServiceAccountKey(key("a@example.com"))?.client_id, null);
});

test("GA4 impersonation: only GA4_IMPERSONATE_EMAIL, trimmed and lower-cased; a non-address is reported", () => {
  assert.deepEqual(readGa4Impersonation({}), { subject: null, invalid: false });
  assert.deepEqual(readGa4Impersonation({ GA4_IMPERSONATE_EMAIL: "  " }), { subject: null, invalid: false });
  assert.deepEqual(readGa4Impersonation({ GA4_IMPERSONATE_EMAIL: " Data@Agency.example " }), {
    subject: "data@agency.example",
    invalid: false,
  });
  assert.deepEqual(readGa4Impersonation({ GA4_IMPERSONATE_EMAIL: "not an address" }), { subject: null, invalid: true });
  // The dropped shared variable is not read.
  assert.deepEqual(readGa4Impersonation({ GOOGLE_IMPERSONATE_EMAIL: "x@agency.example" }), { subject: null, invalid: false });
});

test("subject selection: the JWT carries `subject` only when impersonating, and clients add that address", () => {
  const k = parseServiceAccountKey(key("reader@example-project.iam.gserviceaccount.com"))!;
  const direct = jwtOptions(k, "https://www.googleapis.com/auth/analytics.readonly", null);
  assert.equal("subject" in direct, false);
  assert.deepEqual(direct.scopes, ["https://www.googleapis.com/auth/analytics.readonly"]);
  assert.equal(direct.email, "reader@example-project.iam.gserviceaccount.com");
  const delegated = jwtOptions(k, "https://www.googleapis.com/auth/analytics.readonly", "data@agency.example");
  assert.equal(delegated.subject, "data@agency.example");
  // Still signed by the service account itself.
  assert.equal(delegated.email, "reader@example-project.iam.gserviceaccount.com");

  assert.equal(grantEmail(k, null), "reader@example-project.iam.gserviceaccount.com");
  assert.equal(grantEmail(k, "data@agency.example"), "data@agency.example");
  // No key, nothing to add - delegation still needs the key to sign.
  assert.equal(grantEmail(null, "data@agency.example"), null);
});

test("token endpoint errors: unauthorized_client means delegation only with a subject", () => {
  const unauthorized =
    "unauthorized_client: Client is unauthorized to retrieve access tokens using this method, or client not authorized for any of the scopes requested.";
  assert.equal(serviceAccountTokenProblem(unauthorized, "data@agency.example"), "delegation_unauthorized");
  assert.equal(serviceAccountTokenProblem(unauthorized, null), null);
  assert.equal(serviceAccountTokenProblem("invalid_grant: Invalid email or User ID", "nobody@agency.example"), "subject_invalid");
  assert.equal(serviceAccountTokenProblem("invalid_grant: Invalid JWT Signature.", null), "key_invalid");
  assert.equal(serviceAccountTokenProblem("invalid_grant: Invalid grant: account not found", null), "key_invalid");
  assert.equal(serviceAccountTokenProblem("User does not have sufficient permissions for this property.", null), null);
  assert.equal(serviceAccountTokenProblem(null, null), null);
});

test("token problem messages are Polish, say what to do, and never read as an expired token", () => {
  const delegation = serviceAccountTokenMessage("delegation_unauthorized", { product: "GA4", subject: "data@agency.example" });
  assert.match(delegation, /upoważnienie w admin\.google\.com jeszcze nie ustawione/);
  assert.match(delegation, /data@agency\.example/);
  assert.match(delegation, /Zarządzaj przekazywaniem uprawnień w całej domenie/);
  assert.match(delegation, /analytics\.readonly/);
  const subject = serviceAccountTokenMessage("subject_invalid", { product: "GA4", subject: "nobody@agency.example" });
  assert.match(subject, /GA4_IMPERSONATE_EMAIL/);
  const keyMsg = serviceAccountTokenMessage("key_invalid", { product: "Google Ads", subject: null, envVar: "GOOGLE_ADS_SERVICE_ACCOUNT_JSON" });
  assert.match(keyMsg, /GOOGLE_ADS_SERVICE_ACCOUNT_JSON/);
  for (const m of [delegation, subject, keyMsg]) {
    assert.equal(isServiceAccountMessage(m), true, m);
    // Even quoting Google's invalid_grant, it is not "token wygasł - połącz ponownie".
    assert.equal(isTokenError(`${m} (Google: invalid_grant: Invalid JWT Signature.)`), false, m);
  }
  // A plain dead refresh token still is one.
  assert.equal(isTokenError("invalid_grant: Token has been expired or revoked."), true);
});

test("a GA4 property refusal names the address the client must add as Viewer", () => {
  assert.equal(isGa4PropertyDenied("User does not have sufficient permissions for this property. To learn more about Property ID, see ..."), true);
  assert.equal(isGa4PropertyDenied("7 PERMISSION_DENIED: no access to property 123"), true);
  assert.equal(isGa4PropertyDenied("Quota exceeded"), false);
  const msg = ga4PropertyDeniedMessage("data@agency.example", "312345678");
  assert.match(msg, /^data@agency\.example nie ma dostępu do usługi GA4 312345678/);
  assert.match(msg, /klient musi dodać ten adres jako Czytelnika/);
  assert.match(ga4PropertyDeniedMessage("data@agency.example"), /tej usługi GA4/);
});

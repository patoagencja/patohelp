import assert from "node:assert/strict";
import { test } from "node:test";

import { isServiceAccountMessage, isTokenError } from "./errors.ts";
import {
  adsAuthKind,
  adsRefreshToken,
  adsServiceAccountMessage,
  classifyAdsServiceAccountError,
  deadTokenMessage,
  isAdsServiceAccount,
  isCustomerNotEnabled,
  isInvalidGrant,
  isPerCustomerProblem,
  missingKeyMessage,
  serviceAccountLoginIds,
  shouldTryServiceAccount,
  TOKEN_REFRESH_MARGIN_MS,
  tokenExpiry,
  tokenIsFresh,
  withGoogleDetail,
} from "./google-ads-auth.ts";

// Fake ids only.
const CUSTOMER = "1234567890";
const MCC = "9876543210";

test("auth choice per stored blob: service account, refresh token or nothing", () => {
  assert.equal(adsAuthKind({ mode: "service_account", client_email: "ads@example.iam.gserviceaccount.com" }), "service_account");
  assert.equal(adsAuthKind({ mode: "service_account" }), "service_account");
  assert.equal(adsAuthKind({ refresh_token: "1//rt", account_email: "x@example.com" }), "refresh_token");
  assert.equal(adsAuthKind({ mode: "oauth", refresh_token: "1//rt" }), "refresh_token");
  assert.equal(adsAuthKind("1//bare-token"), "refresh_token");
  assert.equal(adsAuthKind({ refresh_token: "" }), "missing");
  assert.equal(adsAuthKind({}), "missing");
  assert.equal(adsAuthKind(null), "missing");
  assert.equal(adsAuthKind("  "), "missing");
  // A stray refresh_token next to the service-account mode is never used.
  assert.equal(adsAuthKind({ mode: "service_account", refresh_token: "1//old" }), "service_account");
  assert.equal(adsRefreshToken({ mode: "service_account", refresh_token: "1//old" }), null);
  assert.equal(adsRefreshToken({ refresh_token: "1//rt" }), "1//rt");
  assert.equal(isAdsServiceAccount({ mode: "oauth" }), false);
});

test("service account logs in through the agency MCC first, then the stored manager, then directly", () => {
  assert.deepEqual(serviceAccountLoginIds(CUSTOMER, null, MCC), [MCC, CUSTOMER]);
  assert.deepEqual(serviceAccountLoginIds(CUSTOMER, "111-222-3333", "987-654-3210"), [MCC, "1112223333", CUSTOMER]);
  // The stored manager IS the MCC: tried once.
  assert.deepEqual(serviceAccountLoginIds(CUSTOMER, MCC, MCC), [MCC, CUSTOMER]);
  // No MCC configured: direct only.
  assert.deepEqual(serviceAccountLoginIds(CUSTOMER, undefined, undefined), [CUSTOMER]);
  assert.deepEqual(serviceAccountLoginIds(CUSTOMER, null, ""), [CUSTOMER]);
});

test("the access token is reused until shortly before it expires", () => {
  const now = 1_000_000_000_000;
  assert.equal(tokenIsFresh(null, now), false);
  assert.equal(tokenIsFresh({ token: "", expiresAt: now + 3_600_000 }, now), false);
  assert.equal(tokenIsFresh({ token: "t", expiresAt: now + 3_600_000 }, now), true);
  assert.equal(tokenIsFresh({ token: "t", expiresAt: now + TOKEN_REFRESH_MARGIN_MS + 1 }, now), true);
  assert.equal(tokenIsFresh({ token: "t", expiresAt: now + TOKEN_REFRESH_MARGIN_MS }, now), false);
  assert.equal(tokenIsFresh({ token: "t", expiresAt: now - 1 }, now), false);
  // Google's expiry_date when given, an hour otherwise (or when it is nonsense).
  assert.equal(tokenExpiry(now + 1_234_000, now), now + 1_234_000);
  assert.equal(tokenExpiry(null, now), now + 3_600_000);
  assert.equal(tokenExpiry(now - 5, now), now + 3_600_000);
});

test("invalid_grant on a refresh token -> try the service account; nothing else does", () => {
  const dead = "invalid_grant: Token has been expired or revoked.";
  assert.equal(isInvalidGrant(dead), true);
  assert.equal(isInvalidGrant("Token has been expired or revoked."), true);
  assert.equal(isInvalidGrant("Quota exceeded for quota metric"), false);
  assert.equal(isInvalidGrant(null), false);
  // A service-account message quoting invalid_grant is not a dead refresh token.
  assert.equal(isInvalidGrant("Google Ads: klucz konta serwisowego jest nieważny (Google: invalid_grant: Invalid JWT Signature.)"), false);

  assert.equal(shouldTryServiceAccount({ authKind: "refresh_token", error: dead, serviceAccountConfigured: true }), true);
  assert.equal(shouldTryServiceAccount({ authKind: "refresh_token", error: dead, serviceAccountConfigured: false }), false);
  assert.equal(shouldTryServiceAccount({ authKind: "service_account", error: dead, serviceAccountConfigured: true }), false);
  assert.equal(shouldTryServiceAccount({ authKind: "missing", error: dead, serviceAccountConfigured: true }), false);
  assert.equal(
    shouldTryServiceAccount({ authKind: "refresh_token", error: "User doesn't have permission to access customer.", serviceAccountConfigured: true }),
    false
  );
});

test("Google Ads errors map to what the service account lacks", () => {
  assert.equal(
    classifyAdsServiceAccountError(
      "User doesn't have permission to access customer. Note: If you're accessing a client customer, the manager's customer id must be set in the 'login-customer-id' header."
    ),
    "no_access"
  );
  assert.equal(classifyAdsServiceAccountError("USER_PERMISSION_DENIED: ..."), "no_access");
  assert.equal(
    classifyAdsServiceAccountError(
      "NOT_ADS_USER: The Google account that generated the OAuth access tokens is not associated with any Google Ads accounts."
    ),
    "not_ads_user"
  );
  assert.equal(
    classifyAdsServiceAccountError("DEVELOPER_TOKEN_PROHIBITED: Developer token is not allowed with project sent in the request."),
    "developer_token_project"
  );
  assert.equal(
    classifyAdsServiceAccountError("Google Ads API has not been used in project 123 before or it is disabled. Enable it by visiting ..."),
    "api_disabled"
  );
  assert.equal(classifyAdsServiceAccountError("SERVICE_DISABLED"), "api_disabled");
  assert.equal(classifyAdsServiceAccountError("Quota exceeded"), null);
  // A cancelled account is reached, not refused.
  const cancelled = "The customer account can't be accessed because it is not yet enabled or has been deactivated.";
  assert.equal(isCustomerNotEnabled(cancelled), true);
  assert.equal(isCustomerNotEnabled("CUSTOMER_NOT_ENABLED"), true);
  assert.equal(classifyAdsServiceAccountError(cancelled), null);
  assert.equal(isCustomerNotEnabled("User doesn't have permission to access customer."), false);
  assert.equal(classifyAdsServiceAccountError(""), null);
  assert.equal(isPerCustomerProblem("no_access"), true);
  for (const p of ["not_ads_user", "developer_token_project", "api_disabled", "key_invalid", null]) {
    assert.equal(isPerCustomerProblem(p), false, String(p));
  }
});

test("service-account messages say what to do, in Polish, and never read as an expired token", () => {
  const noAccess = adsServiceAccountMessage("no_access", { customerId: CUSTOMER, mcc: MCC });
  assert.equal(
    noAccess,
    "Google Ads: konto serwisowe nie ma dostępu do konta 123-456-7890 – dodaj je w MCC 987-654-3210 (Administracja → Dostęp i bezpieczeństwo) albo podepnij to konto pod MCC."
  );
  assert.match(adsServiceAccountMessage("no_access", { customerId: null, mcc: null }), /do konta klienta – dodaj je w MCC \(/);
  const messages = [
    noAccess,
    adsServiceAccountMessage("not_ads_user", { customerId: null, mcc: MCC }),
    adsServiceAccountMessage("developer_token_project", { customerId: null, mcc: null }),
    adsServiceAccountMessage("api_disabled", { customerId: null, mcc: null }),
    missingKeyMessage("missing", null),
    missingKeyMessage("invalid", "GOOGLE_ADS_SERVICE_ACCOUNT_JSON"),
  ];
  assert.match(messages[1], /„Tylko do odczytu”/);
  assert.match(messages[2], /projektu Google Cloud niż token dewelopera/);
  assert.match(messages[5], /GOOGLE_ADS_SERVICE_ACCOUNT_JSON jest nieczytelna/);
  for (const m of messages) {
    assert.equal(isServiceAccountMessage(m), true, m);
    assert.equal(isTokenError(withGoogleDetail(m, "invalid_grant")), false, m);
  }
});

test("Google's own words are appended, shortened, for the agency", () => {
  assert.equal(withGoogleDetail("X.", null), "X.");
  assert.equal(withGoogleDetail("X.", "  a \n b  "), "X. (Google: a b)");
  const long = withGoogleDetail("X.", "y".repeat(500), 10);
  assert.equal(long, `X. (Google: ${"y".repeat(10)}…)`);
});

test("a dead token the service account couldn't replace points at the service account, not a reconnect", () => {
  const original = "invalid_grant: Token has been expired or revoked.";
  assert.equal(deadTokenMessage(null, original), original);
  assert.equal(isTokenError(deadTokenMessage(null, original)), true);
  const note = adsServiceAccountMessage("no_access", { customerId: CUSTOMER, mcc: MCC });
  const combined = deadTokenMessage(note, original);
  assert.match(combined, /^Token OAuth Google Ads wygasł \(invalid_grant\), a przejście na konto serwisowe nie wyszło: Google Ads: konto serwisowe nie ma dostępu do konta 123-456-7890/);
  assert.equal(isTokenError(combined), false);
  assert.equal(isServiceAccountMessage(combined), true);
});

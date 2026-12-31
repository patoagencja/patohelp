// How a google_ads integration authenticates, and what to say when the
// service-account way fails. Two credential kinds, chosen per integration by
// its stored (encrypted) blob, like GA4's parseGa4Credentials:
//  - refresh token (OAuth, the original way): {"refresh_token": "..."}.
//    Dies with the agency's Google login - and Google now blocks the
//    unverified OAuth app outright, so new ones can't be minted.
//  - service account: {"mode":"service_account"}. A JWT signed with the key
//    in GOOGLE_ADS_SERVICE_ACCOUNT_JSON (else GOOGLE_SERVICE_ACCOUNT_JSON).
//    Never expires; the agency adds the service account's address to its MCC
//    once and every client linked under the MCC is readable. Direct access
//    only - no impersonation (GA4's GA4_IMPERSONATE_EMAIL is GA4's alone).
// Import-free (unit tests run it under Node type stripping).

export interface GoogleAdsServiceAccountCredentials {
  mode: "service_account";
  /** The address given access at save time (display only - the key is in env). */
  client_email?: string | null;
}

export interface GoogleAdsRefreshCredentials {
  mode?: "oauth";
  refresh_token: string;
  /** Google account that granted the token; absent on pre-2026-10 rows. */
  account_email?: string | null;
  scope?: string | null;
  granted_at?: string | null;
}

/** Decrypted credential blob of a `google_ads` integration row. */
export type GoogleAdsCredentials = GoogleAdsRefreshCredentials | GoogleAdsServiceAccountCredentials;

/**
 * Anything the query helpers accept: a bare refresh token (the OAuth
 * callback, older callers) or a whole decrypted blob, which also covers the
 * service account.
 */
export type GoogleAdsAuth = string | GoogleAdsCredentials;

export type AdsAuthKind = "service_account" | "refresh_token" | "missing";

export function isAdsServiceAccount(auth: unknown): auth is GoogleAdsServiceAccountCredentials {
  return !!auth && typeof auth === "object" && (auth as { mode?: unknown }).mode === "service_account";
}

/** Which way a stored blob (or bare token) authenticates. */
export function adsAuthKind(auth: unknown): AdsAuthKind {
  if (isAdsServiceAccount(auth)) return "service_account";
  return adsRefreshToken(auth) ? "refresh_token" : "missing";
}

/** The refresh token inside `auth`, or null (service account, empty blob). */
export function adsRefreshToken(auth: unknown): string | null {
  if (typeof auth === "string") return auth.trim() ? auth : null;
  if (!auth || typeof auth !== "object" || isAdsServiceAccount(auth)) return null;
  const token = (auth as { refresh_token?: unknown }).refresh_token;
  return typeof token === "string" && token ? token : null;
}

/** Parse a decrypted `google_ads` credential JSON string. */
export function parseGoogleAdsCredentials(json: string): GoogleAdsCredentials {
  return JSON.parse(json) as GoogleAdsCredentials;
}

const digitsOnly = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/**
 * login-customer-id order for the service account: the agency MCC first (the
 * recommended setup - the address is a user of the MCC, so every client
 * account linked under it answers), then the manager the account was stored
 * under, then the account itself (the address added straight to it).
 */
export function serviceAccountLoginIds(
  customerId: string,
  manager: string | null | undefined,
  envMcc: string | null | undefined
): string[] {
  const out: string[] = [];
  for (const id of [envMcc, manager, customerId].map(digitsOnly)) {
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

// --- Access token cache -------------------------------------------------------

/** Renew this long before Google's expiry: a query must never start on a dying token. */
export const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
/** Google issues one-hour tokens; assume that when the response omits expiry. */
const DEFAULT_TOKEN_LIFETIME_MS = 3_600_000;

export interface CachedToken {
  token: string;
  expiresAt: number;
}

/** When a freshly issued token expires (expiry_date when given). */
export function tokenExpiry(expiryDate: number | null | undefined, now: number): number {
  return typeof expiryDate === "number" && Number.isFinite(expiryDate) && expiryDate > now
    ? expiryDate
    : now + DEFAULT_TOKEN_LIFETIME_MS;
}

/** Whether the cached token can still be used for a query starting now. */
export function tokenIsFresh(cached: CachedToken | null, now: number, marginMs = TOKEN_REFRESH_MARGIN_MS): boolean {
  return !!cached && !!cached.token && cached.expiresAt - marginMs > now;
}

// --- invalid_grant -> service account -----------------------------------------

/**
 * A refresh token that Google refused for good. Not "any token error": a
 * Meta session message or a quoted service-account message must not count.
 */
export function isInvalidGrant(message: string | null | undefined): boolean {
  const m = (message ?? "").toLowerCase();
  if (!m || m.includes("serwisow")) return false;
  return m.includes("invalid_grant") || m.includes("invalid grant") || m.includes("token has been expired or revoked");
}

/**
 * Whether a failed refresh-token sync should try the service account: only
 * a refresh-token integration, only a dead token (invalid_grant), only when
 * the service account is set up. The caller still proves the service
 * account reads the customer before switching anything.
 */
export function shouldTryServiceAccount(input: {
  authKind: AdsAuthKind;
  error: string | null | undefined;
  serviceAccountConfigured: boolean;
}): boolean {
  return input.authKind === "refresh_token" && input.serviceAccountConfigured && isInvalidGrant(input.error);
}

/**
 * The sync error for an account whose refresh token died and whose service
 * account couldn't take over: what to fix is the service account's access
 * (the OAuth app can't be reconnected), so it leads with that.
 */
export function deadTokenMessage(note: string | null, original: string): string {
  return note ? `Token OAuth Google Ads wygasł (invalid_grant), a przejście na konto serwisowe nie wyszło: ${note}` : original;
}

// --- Service-account errors -----------------------------------------------------

export type AdsServiceAccountProblem =
  /** The address is not a user of this customer (nor of a manager above it). */
  | "no_access"
  /** The address is not a user of any Google Ads account at all. */
  | "not_ads_user"
  /** The key's Cloud project is not the developer token's project. */
  | "developer_token_project"
  /** Google Ads API is off in the key's Cloud project. */
  | "api_disabled";

/** What a Google Ads API error means for the service account, or null. */
export function classifyAdsServiceAccountError(message: string | null | undefined): AdsServiceAccountProblem | null {
  const m = (message ?? "").toLowerCase();
  if (!m) return null;
  if (
    m.includes("has not been used in project") ||
    m.includes("service_disabled") ||
    m.includes("accessnotconfigured") ||
    (m.includes("google ads api") && m.includes("disabled"))
  ) {
    return "api_disabled";
  }
  if (m.includes("developer_token_prohibited") || m.includes("developer token is not allowed")) {
    return "developer_token_project";
  }
  if (m.includes("not_ads_user") || m.includes("not associated with any google ads accounts")) {
    return "not_ads_user";
  }
  if (
    m.includes("user_permission_denied") ||
    m.includes("doesn't have permission to access customer") ||
    m.includes("does not have permission to access customer") ||
    m.includes("caller does not have permission")
  ) {
    return "no_access";
  }
  return null;
}

/**
 * The login reached the customer, but it is cancelled / not yet enabled.
 * Proof of access (the account is linked), not a missing permission.
 */
export function isCustomerNotEnabled(message: string | null | undefined): boolean {
  const m = (message ?? "").toLowerCase();
  return m.includes("customer_not_enabled") || m.includes("not yet enabled or has been deactivated");
}

/** Problems that are about one customer; every other one stops the whole check. */
export function isPerCustomerProblem(problem: string | null | undefined): boolean {
  return problem === "no_access";
}

function formatCustomerId(id: string): string {
  const d = digitsOnly(id);
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : String(id);
}

/**
 * The agency's Polish message (sync_runs, "Sprawdź"): says what to do.
 * Always contains "konto serwisowe" in some form (see errors.ts).
 */
export function adsServiceAccountMessage(
  problem: AdsServiceAccountProblem,
  ctx: { customerId: string | null; mcc: string | null }
): string {
  const inMcc = ctx.mcc ? `w MCC ${formatCustomerId(ctx.mcc)}` : "w MCC";
  switch (problem) {
    case "no_access":
      return `Google Ads: konto serwisowe nie ma dostępu do konta ${ctx.customerId ? formatCustomerId(ctx.customerId) : "klienta"} – dodaj je ${inMcc} (Administracja → Dostęp i bezpieczeństwo) albo podepnij to konto pod MCC.`;
    case "not_ads_user":
      return `Google Ads: konto serwisowe nie ma dostępu do żadnego konta Google Ads – dodaj je ${inMcc} (Administracja → Dostęp i bezpieczeństwo → + → „Tylko do odczytu”).`;
    case "developer_token_project":
      return "Google Ads: konto serwisowe pochodzi z innego projektu Google Cloud niż token dewelopera – utwórz je (i klucz JSON) w projekcie, w którym token dewelopera ma włączone Google Ads API, i podmień GOOGLE_ADS_SERVICE_ACCOUNT_JSON.";
    case "api_disabled":
      return "Google Ads: w projekcie Google Cloud konta serwisowego Google Ads API jest wyłączone – włącz je (APIs & Services → Library → Google Ads API) albo użyj konta serwisowego z projektu tokenu dewelopera.";
  }
}

/** The message plus Google's own words, shortened: the agency's technical detail. */
export function withGoogleDetail(message: string, raw: string | null | undefined, max = 180): string {
  const detail = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!detail) return message;
  return `${message} (Google: ${detail.length > max ? `${detail.slice(0, max)}…` : detail})`;
}

/** Missing or unreadable key while an integration is set to the service account. */
export function missingKeyMessage(problem: "missing" | "invalid", envVar: string | null): string {
  return problem === "invalid"
    ? `Google Ads ustawione na konto serwisowe, ale zmienna ${envVar ?? "GOOGLE_ADS_SERVICE_ACCOUNT_JSON"} jest nieczytelna – wklej na Vercelu cały plik JSON klucza (albo base64).`
    : "Google Ads ustawione na konto serwisowe, ale na serwerze brak zmiennej GOOGLE_ADS_SERVICE_ACCOUNT_JSON (ani GOOGLE_SERVICE_ACCOUNT_JSON).";
}

// Google service account JSON keys from env vars, shared by GA4 and Google
// Ads. The two may use different service accounts: GA4's address is what
// clients add to their property (so it lives in a project with a readable
// name), while the Ads one must come from the developer token's own Cloud
// project and is only ever seen inside the agency MCC.
// Import-free (unit tests run it under Node type stripping).

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  /** Cloud project the key belongs to (display only; absent in hand-made keys). */
  project_id: string | null;
  /** Numeric OAuth client id: what admin.google.com authorises for delegation. */
  client_id: string | null;
}

/** GA4 reads its own variable first, then the shared one. */
export const GA4_SERVICE_ACCOUNT_ENV = ["GA4_SERVICE_ACCOUNT_JSON", "GOOGLE_SERVICE_ACCOUNT_JSON"] as const;
/** Google Ads reads its own variable first, then the shared one. */
export const ADS_SERVICE_ACCOUNT_ENV = ["GOOGLE_ADS_SERVICE_ACCOUNT_JSON", "GOOGLE_SERVICE_ACCOUNT_JSON"] as const;

/**
 * The downloaded JSON key, raw or base64-encoded (some dashboards mangle
 * multi-line values), with private keys whose newlines arrived as a literal
 * "\n" repaired. Null when empty or unreadable.
 */
export function parseServiceAccountKey(raw: string | null | undefined): ServiceAccountKey | null {
  const text0 = raw?.trim();
  if (!text0) return null;
  try {
    const text = text0.startsWith("{") ? text0 : Buffer.from(text0, "base64").toString("utf8");
    const parsed = JSON.parse(text) as Partial<Record<keyof ServiceAccountKey, unknown>>;
    if (typeof parsed.client_email !== "string" || !parsed.client_email) return null;
    if (typeof parsed.private_key !== "string" || !parsed.private_key) return null;
    const clientId = typeof parsed.client_id === "number" ? String(parsed.client_id) : parsed.client_id;
    return {
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, "\n"),
      project_id: typeof parsed.project_id === "string" && parsed.project_id ? parsed.project_id : null,
      client_id: typeof clientId === "string" && /^\d+$/.test(clientId.trim()) ? clientId.trim() : null,
    };
  } catch {
    return null;
  }
}

export type ServiceAccountKeyLookup =
  | { key: ServiceAccountKey; envVar: string; problem: null }
  /** envVar: the variable that is set but unreadable; null when none is set. */
  | { key: null; envVar: string | null; problem: "missing" | "invalid" };

/**
 * The first of `names` that is set decides. A set but unreadable variable
 * does NOT fall through to the next one: the shared key may belong to a
 * different service account (another project, another address clients
 * added), and silently using it would turn a typo into confusing access
 * errors instead of naming the variable to fix.
 */
export function readServiceAccountKeyFrom(
  env: Record<string, string | undefined>,
  names: readonly string[]
): ServiceAccountKeyLookup {
  for (const name of names) {
    const raw = env[name];
    if (!raw?.trim()) continue;
    const key = parseServiceAccountKey(raw);
    return key ? { key, envVar: name, problem: null } : { key: null, envVar: name, problem: "invalid" };
  }
  return { key: null, envVar: null, problem: "missing" };
}

// --- GA4 domain-wide delegation (optional) ----------------------------------
// Off unless GA4_IMPERSONATE_EMAIL is set. Then the GA4 JWT signs in as that
// user of the agency's own domain (Cloud Identity or Workspace) - clients add
// an ordinary agency address as Viewer instead of a long
// *.iam.gserviceaccount.com one, and the service account itself needs no GA4
// access. A domain admin authorises the service account's numeric client id
// for analytics.readonly in admin.google.com. Google Ads never impersonates:
// a delegated user would have to accept a Google Ads e-mail invite, a
// service account added to the MCC doesn't.

export const GA4_IMPERSONATE_ENV = "GA4_IMPERSONATE_EMAIL";

/** Where the domain admin authorises the client id (admin.google.com, Polish UI). */
export const DELEGATION_ADMIN_PATH =
  "admin.google.com → Zabezpieczenia → Dostęp do danych i kontrola → Ustawienia API → Zarządzaj przekazywaniem uprawnień w całej domenie → Dodaj nowy";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The user GA4 acts as: null when unset (direct service-account access). A
 * value that is not an e-mail is reported (`invalid`) rather than used, so a
 * typo shows up in the setup card instead of as token errors.
 */
export function readGa4Impersonation(env: Record<string, string | undefined>): {
  subject: string | null;
  invalid: boolean;
} {
  const raw = env[GA4_IMPERSONATE_ENV]?.trim();
  if (!raw) return { subject: null, invalid: false };
  return EMAIL.test(raw) ? { subject: raw.toLowerCase(), invalid: false } : { subject: null, invalid: true };
}

/**
 * The address clients add as Viewer: the impersonated user when delegation
 * is on, otherwise the service account's own e-mail. Null without a usable
 * key - delegation still signs with the service account's key.
 */
export function grantEmail(key: ServiceAccountKey | null, subject: string | null): string | null {
  if (!key) return null;
  return subject ?? key.client_email;
}

/** JWT options for a key: `subject` only when impersonating. */
export function jwtOptions(
  key: ServiceAccountKey,
  scope: string,
  subject: string | null
): { email: string; key: string; scopes: string[]; subject?: string } {
  return {
    email: key.client_email,
    key: key.private_key,
    scopes: [scope],
    ...(subject ? { subject } : {}),
  };
}

// --- Token endpoint problems ------------------------------------------------

export type ServiceAccountTokenProblem =
  /** unauthorized_client with a subject: admin.google.com hasn't authorised the client id + scope. */
  | "delegation_unauthorized"
  /** The impersonated address is not a user Google can sign in as. */
  | "subject_invalid"
  /** The key was deleted / disabled, or the service account no longer exists. */
  | "key_invalid";

/**
 * Why Google's token endpoint refused the service account's JWT, from the
 * error text google-auth-library throws ("<error>: <error_description>").
 * Null for anything that is not a sign-in problem.
 */
export function serviceAccountTokenProblem(
  message: string | null | undefined,
  subject: string | null
): ServiceAccountTokenProblem | null {
  const m = (message ?? "").toLowerCase();
  if (!m) return null;
  // Without a subject unauthorized_client is no delegation matter; it falls
  // through to the caller's generic handling.
  if (subject && m.includes("unauthorized_client")) return "delegation_unauthorized";
  if (subject && (m.includes("invalid email or user id") || m.includes("invalid_grant: invalid email"))) {
    return "subject_invalid";
  }
  if (
    m.includes("invalid jwt signature") ||
    m.includes("account not found") ||
    m.includes("no key could be found") ||
    m.includes("invalid_client") ||
    m.includes("service account is disabled") ||
    m.includes("account disabled")
  ) {
    return "key_invalid";
  }
  return null;
}

/**
 * The agency's Polish message for a token problem. Every service-account
 * message says "konto serwisowe" in some form: errors.ts recognises that, so
 * an invalid_grant quoted here never reads as "token wygasł - połącz
 * ponownie" (there is nothing to reconnect).
 */
export function serviceAccountTokenMessage(
  problem: ServiceAccountTokenProblem,
  ctx: { product: string; subject: string | null; envVar?: string | null }
): string {
  switch (problem) {
    case "delegation_unauthorized":
      return `${ctx.product}: upoważnienie w admin.google.com jeszcze nie ustawione - konto serwisowe nie może działać jako ${ctx.subject ?? "ten adres"}. ${DELEGATION_ADMIN_PATH}: identyfikator klienta konta serwisowego i zakres analytics.readonly (oba w Ustawieniach panelu → Połączenia bez rozłączeń). Działa po kilku minutach.`;
    case "subject_invalid":
      return `${ctx.product}: konto serwisowe nie może działać jako ${ctx.subject ?? "ten adres"} - to nie jest użytkownik domeny agencji (Cloud Identity / Workspace). Popraw ${GA4_IMPERSONATE_ENV} na Vercelu.`;
    case "key_invalid":
      return `${ctx.product}: klucz konta serwisowego jest nieważny (usunięty, wyłączony albo konto usunięte) - wygeneruj nowy klucz JSON i podmień ${ctx.envVar ?? "zmienną z kluczem"} na Vercelu.`;
  }
}

/** A GA4 Data/Admin API refusal for one property (the address is not a Viewer there). */
export function isGa4PropertyDenied(message: string | null | undefined): boolean {
  const m = (message ?? "").toLowerCase();
  return (
    m.includes("does not have sufficient permissions for this property") ||
    m.includes("user does not have sufficient permissions") ||
    (m.includes("permission_denied") && m.includes("propert"))
  );
}

/** "<adres> nie ma dostępu do tej usługi GA4 - klient musi dodać ten adres jako Czytelnika." */
export function ga4PropertyDeniedMessage(address: string | null, propertyId?: string | null): string {
  const who = address ?? "Adres agencji";
  const which = propertyId ? `usługi GA4 ${propertyId}` : "tej usługi GA4";
  return `${who} nie ma dostępu do ${which} - klient musi dodać ten adres jako Czytelnika (GA4 → Administracja → Zarządzanie dostępem do usługi).`;
}

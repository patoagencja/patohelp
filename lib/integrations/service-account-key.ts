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
    return {
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, "\n"),
      project_id: typeof parsed.project_id === "string" && parsed.project_id ? parsed.project_id : null,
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

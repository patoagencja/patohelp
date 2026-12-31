import type { SupabaseClient } from "@supabase/supabase-js";

import { agencyTokenCandidates, selectedAdAccounts, type IdentityRow } from "@/lib/connections/attach";
import { assetKey, formatGoogleCustomerId } from "@/lib/connections/ids";
import type { MetaCredentials } from "@/lib/integrations/credentials";
import { decrypt, encrypt } from "@/lib/integrations/encryption";
import { getServiceAccountEmail } from "@/lib/integrations/ga4";
import { adsServiceAccountSetup, listAccessibleCustomerIds, listAgencyCustomers } from "@/lib/integrations/google-ads";
import type { GoogleOAuthCredentials } from "@/lib/integrations/google-identity";
import { canReadBusiness } from "@/lib/integrations/meta-ads";

// The agency's permanent identities, one per platform. Clients never log in
// to anything: they grant one of these read access in their own account.
//  - Meta: a Business Manager system user token (never expires).
//  - Google Ads: the agency service account added to the MCC
//    (GOOGLE_ADS_SERVICE_ACCOUNT_JSON); before it, the agency's own Google
//    refresh token that reaches the MCC.
//  - GA4: the service account in GA4_SERVICE_ACCOUNT_JSON, else the shared
//    GOOGLE_SERVICE_ACCOUNT_JSON (env, no token).
// Tokens live encrypted in agency_credentials (migration 0049, service role
// only). Before that migration they are found among stored integrations,
// so nothing here needs the table to work.

const TABLE = "agency_credentials";

export type IdentityProvider = "meta_ads" | "google_ads";

/** META_AGENCY_BUSINESS_ID, digits only; null when unset. */
export function agencyBusinessId(): string | null {
  const v = (process.env.META_AGENCY_BUSINESS_ID ?? "").replace(/\D/g, "");
  return v || null;
}

/** GOOGLE_ADS_LOGIN_CUSTOMER_ID (the agency MCC), digits only; null when unset. */
export function agencyMccId(): string | null {
  const v = (process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID ?? "").replace(/\D/g, "");
  return v.length === 10 ? v : null;
}

/** What the client pastes, per platform: our Business ID, MCC ID, service account address. */
export function grantValues(): Record<"meta_ads" | "google_ads" | "ga4", string | null> {
  const mcc = agencyMccId();
  return {
    meta_ads: agencyBusinessId(),
    google_ads: mcc ? formatGoogleCustomerId(mcc) : null,
    ga4: getServiceAccountEmail(),
  };
}

function readJson(encrypted: unknown): Record<string, unknown> | null {
  if (typeof encrypted !== "string" || !encrypted) return null;
  try {
    return JSON.parse(decrypt(encrypted)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The stored identity row, or undefined when the table isn't there (or can't be read). */
async function readTable(
  admin: SupabaseClient,
  provider: IdentityProvider
): Promise<Record<string, unknown> | null | undefined> {
  try {
    const { data, error } = await admin
      .from(TABLE)
      .select("credentials_encrypted")
      .eq("provider", provider)
      .maybeSingle();
    if (error) return undefined;
    return readJson(data?.credentials_encrypted);
  } catch {
    return undefined;
  }
}

/** Integration rows that may hold the agency's token (fallback without the table). */
async function storedRows(admin: SupabaseClient, provider: IdentityProvider): Promise<IdentityRow[]> {
  const { data } = await admin
    .from("integrations")
    .select("provider, credentials_encrypted, updated_at")
    .eq("provider", provider);
  return (data ?? []).map((r) => ({
    provider: String(r.provider),
    credentials: readJson(r.credentials_encrypted),
    updatedAt: (r.updated_at as string | null) ?? null,
  }));
}

/**
 * The agency's Meta system user credentials. From the table when saved;
 * otherwise the newest stored system user token - one that can read our
 * business (META_AGENCY_BUSINESS_ID) when that is set, so a token a client
 * once generated in their own Business Manager is never mistaken for ours.
 * Makes Graph calls only in the fallback: call it from explicit actions and
 * crons, never on page load.
 */
export async function loadMetaIdentity(admin: SupabaseClient): Promise<MetaCredentials | null> {
  const stored = await readTable(admin, "meta_ads");
  if (stored && typeof stored.access_token === "string") return stored as unknown as MetaCredentials;
  const business = agencyBusinessId();
  for (const c of agencyTokenCandidates(await storedRows(admin, "meta_ads"), "meta_ads")) {
    const token = c.access_token as string;
    if (!business || (await canReadBusiness(token, business))) return c as unknown as MetaCredentials;
  }
  return null;
}

/**
 * The agency's Google refresh token: from the table when saved, otherwise
 * the newest stored Google Ads token that reaches the MCC directly. Same
 * rule as above: explicit actions and crons only.
 */
export async function loadGoogleIdentity(admin: SupabaseClient): Promise<GoogleOAuthCredentials | null> {
  const stored = await readTable(admin, "google_ads");
  if (stored && typeof stored.refresh_token === "string") return stored as unknown as GoogleOAuthCredentials;
  const mcc = agencyMccId();
  if (!mcc) return null;
  for (const c of agencyTokenCandidates(await storedRows(admin, "google_ads"), "google_ads")) {
    const ids = await listAccessibleCustomerIds(c.refresh_token as string).catch(() => [] as string[]);
    if (ids.includes(mcc)) return c as unknown as GoogleOAuthCredentials;
  }
  return null;
}

/**
 * Whether stored credentials are the agency identity, from the database
 * only (safe on page load; display, never a security decision): the saved
 * identity token when there is one, otherwise the newest candidate.
 */
export async function storedIsAgencyIdentity(
  admin: SupabaseClient,
  provider: IdentityProvider,
  credentials: Record<string, unknown> | null
): Promise<boolean> {
  if (!credentials) return false;
  // The Google Ads service account is the agency identity by definition.
  if (provider === "google_ads" && credentials.mode === "service_account") return true;
  const field = provider === "meta_ads" ? "access_token" : "refresh_token";
  const token = credentials[field];
  if (typeof token !== "string" || !token) return false;
  const table = await readTable(admin, provider);
  const agency =
    table && typeof table[field] === "string"
      ? table
      : agencyTokenCandidates(await storedRows(admin, provider), provider, 1)[0] ?? null;
  return !!agency && agency[field] === token;
}

/** Which identities exist, from the database only (safe on page load). */
export async function readIdentityPresence(admin: SupabaseClient): Promise<{
  meta: { configured: boolean; name: string | null };
  google: { configured: boolean; email: string | null };
  ga4: { configured: boolean; email: string | null };
}> {
  const [metaTable, googleTable] = await Promise.all([readTable(admin, "meta_ads"), readTable(admin, "google_ads")]);
  let meta = metaTable && typeof metaTable.access_token === "string" ? metaTable : null;
  let google = googleTable && typeof googleTable.refresh_token === "string" ? googleTable : null;
  if (!meta) meta = agencyTokenCandidates(await storedRows(admin, "meta_ads"), "meta_ads", 1)[0] ?? null;
  if (!google && agencyMccId()) {
    google = agencyTokenCandidates(await storedRows(admin, "google_ads"), "google_ads", 1)[0] ?? null;
  }
  const saEmail = getServiceAccountEmail();
  const adsSa = adsServiceAccountSetup();
  const identityName = (meta?.identity as { name?: unknown } | null | undefined)?.name;
  return {
    meta: { configured: !!meta && !!agencyBusinessId(), name: typeof identityName === "string" ? identityName : null },
    google: {
      // Clients link their account under the MCC either way; what reads it is
      // the service account when its key is set, else the agency token.
      configured: (adsSa.configured || !!google) && !!agencyMccId(),
      email: adsSa.configured ? adsSa.email : typeof google?.account_email === "string" ? google.account_email : null,
    },
    ga4: { configured: !!saEmail, email: saEmail },
  };
}

/**
 * After the agency reconnects its Google account: every client connected
 * through an older token of the SAME Google account takes the new one, when
 * the new token reaches all of that client's selected accounts. propagate.ts
 * can't do this for clients linked under the MCC - it checks only the
 * customers a token reaches directly, and an MCC's client accounts are not
 * among them. Returns how many clients were updated; never throws.
 */
export async function followAgencyGoogleIdentity(
  admin: SupabaseClient,
  next: GoogleOAuthCredentials,
  skipClientId: string
): Promise<number> {
  const email = next.account_email?.toLowerCase();
  const mcc = agencyMccId();
  if (!email || !mcc || !next.refresh_token) return 0;
  try {
    const { data } = await admin
      .from("integrations")
      .select("client_id, account_ids, credentials_encrypted")
      .eq("provider", "google_ads")
      .neq("client_id", skipClientId);
    const holders = (data ?? []).filter((r) => {
      const c = readJson(r.credentials_encrypted);
      return (
        typeof c?.account_email === "string" &&
        c.account_email.toLowerCase() === email &&
        c.refresh_token !== next.refresh_token
      );
    });
    if (!holders.length) return 0;
    const { accounts, mccReachable } = await listAgencyCustomers(next.refresh_token, mcc);
    if (!mccReachable) return 0;
    const reachable = new Set(accounts.map((a) => assetKey(a.id)));
    let updated = 0;
    for (const row of holders) {
      const selected = selectedAdAccounts(row.account_ids);
      if (!selected.length || !selected.every((a) => reachable.has(assetKey(a.id)))) continue;
      const { error } = await admin
        .from("integrations")
        .update({ credentials_encrypted: encrypt(JSON.stringify(next)), updated_at: new Date().toISOString() })
        .eq("client_id", row.client_id)
        .eq("provider", "google_ads");
      if (!error) updated += 1;
    }
    return updated;
  } catch (err) {
    console.warn("[connections] agency Google token not followed", err instanceof Error ? err.message : "error");
    return 0;
  }
}

/**
 * Remember a token as the agency identity. Best effort: before migration
 * 0049 there is no table and the fallback above keeps working.
 */
export async function saveAgencyIdentity(
  admin: SupabaseClient,
  provider: IdentityProvider,
  credentials: MetaCredentials | GoogleOAuthCredentials,
  identity: string | null,
  userId: string | null
): Promise<boolean> {
  try {
    const { error } = await admin.from(TABLE).upsert(
      {
        provider,
        credentials_encrypted: encrypt(JSON.stringify(credentials)),
        identity,
        updated_at: new Date().toISOString(),
        updated_by: userId,
      },
      { onConflict: "provider" }
    );
    if (error) {
      console.warn("[connections] agency identity not saved", provider, error.code ?? error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[connections] agency identity not saved", provider, err instanceof Error ? err.message : "error");
    return false;
  }
}

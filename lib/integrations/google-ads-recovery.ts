import type { SupabaseClient } from "@supabase/supabase-js";

import { selectedAdAccounts } from "@/lib/connections/attach";
import { assetKey } from "@/lib/connections/ids";
import { decrypt, encrypt } from "@/lib/integrations/encryption";
import { describeError } from "@/lib/integrations/errors";
import {
  adsServiceAccountConfigured,
  adsServiceAccountCredentials,
  listAgencyCustomers,
  probeCustomerViaServiceAccount,
} from "@/lib/integrations/google-ads";
import {
  adsAuthKind,
  isAdsServiceAccount,
  shouldTryServiceAccount,
  type GoogleAdsServiceAccountCredentials,
} from "@/lib/integrations/google-ads-auth";

// Moving google_ads integrations from the agency's OAuth refresh token to the
// agency service account. Google now blocks the unverified OAuth app, so a
// dead refresh token can't be renewed; the service account (added once to
// the agency MCC) reads every client linked under it. Only credentials
// change here - accounts, selections and history stay as they are.

function readCreds(encrypted: unknown): Record<string, unknown> | null {
  if (typeof encrypted !== "string" || !encrypted) return null;
  try {
    return JSON.parse(decrypt(encrypted)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function storeServiceAccount(
  admin: SupabaseClient,
  clientId: string,
  creds: GoogleAdsServiceAccountCredentials
): Promise<boolean> {
  const { error } = await admin
    .from("integrations")
    .update({
      credentials_encrypted: encrypt(JSON.stringify(creds)),
      // Saved after the failed run started: the health check reads it as
      // reconnected ("dociągniemy dane") instead of "token wygasł".
      updated_at: new Date().toISOString(),
    })
    .eq("client_id", clientId)
    .eq("provider", "google_ads");
  if (error) {
    console.error("[google-ads] switch to the service account not saved", clientId, error.code ?? error.message);
    return false;
  }
  return true;
}

export type RecoveryResult =
  | { switched: GoogleAdsServiceAccountCredentials; note: null }
  /** note: why the service account couldn't take over (agency wording), when it was tried. */
  | { switched: null; note: string | null };

/**
 * After a refresh-token sync of `customerId` failed: when the token is dead
 * (invalid_grant) and the service account reads that customer, store
 * service-account credentials for the client and return them, so the caller
 * carries on with them. Otherwise nothing changes; `note` says what stopped
 * the service account, for the sync's error message. Never throws.
 */
export async function recoverWithServiceAccount(
  admin: SupabaseClient,
  clientId: string,
  auth: unknown,
  error: unknown,
  customerId: string
): Promise<RecoveryResult> {
  if (
    !shouldTryServiceAccount({
      authKind: adsAuthKind(auth),
      error: describeError(error),
      serviceAccountConfigured: adsServiceAccountConfigured(),
    })
  ) {
    return { switched: null, note: null };
  }
  const creds = adsServiceAccountCredentials();
  if (!creds) return { switched: null, note: null };
  try {
    const probe = await probeCustomerViaServiceAccount(customerId);
    if (!probe.readable) return { switched: null, note: probe.error?.message ?? null };
  } catch (err) {
    const note = describeError(err);
    console.warn("[google-ads] service account check failed during recovery", note);
    return { switched: null, note };
  }
  if (!(await storeServiceAccount(admin, clientId, creds))) return { switched: null, note: null };
  console.info(`[google-ads] client ${clientId}: refresh token dead (invalid_grant), switched to the service account`);
  return { switched: creds, note: null };
}

export interface SwitchAllResult {
  switched: Array<{ clientId: string; name: string }>;
  /** Left on their credentials: the service account doesn't read every selected account. */
  skipped: Array<{ clientId: string; name: string; missing: string[] }>;
  /** Already on the service account. */
  already: number;
  /** No selected account: nothing to verify, nothing switched. */
  empty: number;
}

/** Per-account probes beyond the MCC listing, at most this many per run (each is a query or two). */
const PROBE_BUDGET = 40;

/**
 * Every google_ads integration whose selected accounts the service account
 * ALL reads moves to service-account credentials; the rest are left
 * untouched (switching would cut the accounts it can't read). One MCC
 * listing covers the accounts linked under the agency MCC; others are
 * probed one by one. Throws only when the service account can't be used at
 * all (key, project, API) - with the agency's message.
 */
export async function switchAllToServiceAccount(admin: SupabaseClient, mccId: string | null): Promise<SwitchAllResult> {
  const creds = adsServiceAccountCredentials();
  if (!creds) throw new Error("Brak klucza konta serwisowego Google Ads na serwerze (GOOGLE_ADS_SERVICE_ACCOUNT_JSON).");

  const { data, error } = await admin
    .from("integrations")
    .select("client_id, credentials_encrypted, account_ids")
    .eq("provider", "google_ads");
  if (error) throw new Error(error.message);

  const result: SwitchAllResult = { switched: [], skipped: [], already: 0, empty: 0 };
  const candidates: Array<{ clientId: string; selected: Array<{ id: string; name: string | null }> }> = [];
  for (const row of data ?? []) {
    if (isAdsServiceAccount(readCreds(row.credentials_encrypted))) {
      result.already += 1;
      continue;
    }
    const selected = selectedAdAccounts(row.account_ids);
    if (!selected.length) {
      result.empty += 1;
      continue;
    }
    candidates.push({ clientId: String(row.client_id), selected });
  }
  if (!candidates.length) return result;

  // One listing for everything under the MCC; a global refusal throws here.
  const readable = new Set<string>();
  const listed = await listAgencyCustomers(creds, mccId);
  for (const a of listed.accounts) readable.add(assetKey(a.id));

  const unreadable = new Set<string>();
  let probes = 0;
  const canRead = async (id: string): Promise<boolean | null> => {
    const k = assetKey(id);
    if (readable.has(k)) return true;
    if (unreadable.has(k)) return false;
    if (probes >= PROBE_BUDGET) return null;
    probes += 1;
    const probe = await probeCustomerViaServiceAccount(k);
    (probe.readable ? readable : unreadable).add(k);
    return probe.readable;
  };

  const { data: clients } = await admin
    .from("clients")
    .select("id, name")
    .in(
      "id",
      candidates.map((c) => c.clientId)
    );
  const names = new Map((clients ?? []).map((c) => [String(c.id), String(c.name)]));

  for (const c of candidates) {
    const missing: string[] = [];
    for (const a of c.selected) {
      // null = not checked (probe budget spent): not proven, so not switched.
      if ((await canRead(a.id)) !== true) missing.push(a.id);
    }
    const name = names.get(c.clientId) ?? c.clientId;
    if (missing.length) {
      result.skipped.push({ clientId: c.clientId, name, missing });
      continue;
    }
    if (await storeServiceAccount(admin, c.clientId, creds)) result.switched.push({ clientId: c.clientId, name });
  }
  if (result.switched.length) {
    console.info(`[google-ads] moved ${result.switched.length} integration(s) to the service account`);
  }
  return result;
}

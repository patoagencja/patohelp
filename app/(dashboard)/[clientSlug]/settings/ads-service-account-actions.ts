"use server";

import { revalidatePath } from "next/cache";

import { agencyMccId } from "@/lib/connections/identities";
import { formatGoogleCustomerId } from "@/lib/connections/ids";
import { describeError } from "@/lib/integrations/errors";
import {
  adsServiceAccountCredentials,
  adsServiceAccountSetup,
  listAgencyCustomers,
} from "@/lib/integrations/google-ads";
import { missingKeyMessage } from "@/lib/integrations/google-ads-auth";
import { switchAllToServiceAccount } from "@/lib/integrations/google-ads-recovery";
import { requireAgencyClientAccess } from "@/lib/integrations/guard";
import { createAdminClient } from "@/lib/supabase/admin";

// The agency's Google Ads service-account setup card (Ustawienia → Połączenia
// bez rozłączeń). Explicit agency actions: the only place outside the crons
// where the Ads API is called for this, never on page load.

export type AdsServiceAccountCheck =
  | { ok: true; mcc: string | null; accounts: number; sample: string[] }
  | { ok: false; error: string };

export type AdsServiceAccountSwitch =
  | {
      ok: true;
      switched: string[];
      skipped: Array<{ name: string; missing: string[] }>;
      already: number;
      empty: number;
    }
  | { ok: false; error: string };

function notConfigured(): string {
  const setup = adsServiceAccountSetup();
  return missingKeyMessage(setup.problem === "invalid" ? "invalid" : "missing", setup.envVar).replace(
    "Google Ads ustawione na konto serwisowe, ale ",
    "Konto serwisowe Google Ads: "
  );
}

/** "Sprawdź": does the service account reach the agency MCC, and how many client accounts under it. */
export async function checkAdsServiceAccount(clientSlug: string): Promise<AdsServiceAccountCheck> {
  const access = await requireAgencyClientAccess(String(clientSlug));
  if (!access.ok) return { ok: false, error: "Brak dostępu." };
  const creds = adsServiceAccountCredentials();
  if (!creds) return { ok: false, error: notConfigured() };
  const mcc = agencyMccId();
  try {
    const { accounts, mccReachable } = await listAgencyCustomers(creds, mcc);
    if (mcc && !mccReachable) {
      return {
        ok: false,
        error: `Konto serwisowe nie widzi jeszcze MCC ${formatGoogleCustomerId(mcc)} - dodaj je (kroki powyżej). Jeśli już dodane: przy zatwierdzaniu przez wiele osób dostęp działa dopiero po akceptacji drugiego administratora.`,
      };
    }
    return {
      ok: true,
      mcc: mcc ? formatGoogleCustomerId(mcc) : null,
      accounts: accounts.length,
      sample: accounts.slice(0, 5).map((a) => a.name),
    };
  } catch (err) {
    const message = describeError(err);
    console.error("[google-ads/service-account] check failed", message);
    return { ok: false, error: message };
  }
}

/**
 * Move every google_ads integration whose selected accounts the service
 * account all reads onto service-account credentials; leave the rest.
 */
export async function switchAllAdsToServiceAccount(clientSlug: string): Promise<AdsServiceAccountSwitch> {
  const access = await requireAgencyClientAccess(String(clientSlug));
  if (!access.ok) return { ok: false, error: "Brak dostępu." };
  if (!adsServiceAccountCredentials()) return { ok: false, error: notConfigured() };
  try {
    const result = await switchAllToServiceAccount(createAdminClient(), agencyMccId());
    if (result.switched.length) revalidatePath("/", "layout");
    return {
      ok: true,
      switched: result.switched.map((c) => c.name),
      skipped: result.skipped.map((c) => ({ name: c.name, missing: c.missing.map(formatGoogleCustomerId) })),
      already: result.already,
      empty: result.empty,
    };
  } catch (err) {
    const message = describeError(err);
    console.error("[google-ads/service-account] switch failed", message);
    return { ok: false, error: message };
  }
}

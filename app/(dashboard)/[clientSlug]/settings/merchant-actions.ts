"use server";

import { revalidatePath, revalidateTag } from "next/cache";

import { clientDataTag } from "@/lib/dashboard/sync-cache";
import { requireAgencyClientAccess } from "@/lib/integrations/guard";
import { merchantServiceAccountSetup, probeMerchantAccess } from "@/lib/integrations/merchant-center";
import {
  emptySnapshot,
  MERCHANT_CONFIG_KEY,
  MERCHANT_STATUS_KEY,
  merchantAccessMessage,
  normalizeMerchantId,
  readMerchantConfig,
  readMerchantSnapshot,
  recordAccessOk,
  recordFailure,
} from "@/lib/integrations/merchant-status";
import { deleteSyncState, readClientSyncStates, writeSyncState } from "@/lib/integrations/sync-state";
import { createAdminClient } from "@/lib/supabase/admin";

// Ustawienia → Integracje → Google Merchant Center (shops). Agency only:
// save the shop's Merchant Center id and "Sprawdź" whether the service
// account reads it - the only place outside the Google Ads cron where
// Merchant Center is called, and only on that click.

export interface MerchantActionResult {
  ok: boolean;
  text: string;
  /** Set only when a save went through: the id now saved (null: cleared). */
  saved?: string | null;
}

const INVALID_ID = "To nie wygląda na ID Merchant Center - wpisz same cyfry, np. 123456789.";

async function savedConfig(clientId: string) {
  const states = await readClientSyncStates(createAdminClient(), clientId, [MERCHANT_CONFIG_KEY, MERCHANT_STATUS_KEY]);
  return {
    config: readMerchantConfig(states?.get(MERCHANT_CONFIG_KEY)),
    snapshot: readMerchantSnapshot(states?.get(MERCHANT_STATUS_KEY)),
  };
}

/** Tries `merchantId` as the service account; records the answer when it is the saved id. */
async function probe(clientId: string, merchantId: string, record: boolean): Promise<MerchantActionResult> {
  const setup = merchantServiceAccountSetup();
  const res = await probeMerchantAccess(merchantId);
  if (record) {
    const { snapshot } = await savedConfig(clientId);
    const base = snapshot && snapshot.merchantId === merchantId ? snapshot : emptySnapshot(merchantId);
    const nowIso = new Date().toISOString();
    await writeSyncState(
      createAdminClient(),
      clientId,
      MERCHANT_STATUS_KEY,
      res.ok ? recordAccessOk(base, nowIso) : recordFailure(base, res.failure, nowIso)
    );
  }
  if (res.ok) {
    const sample = res.sampleTitle ? ` (np. „${res.sampleTitle.slice(0, 60)}”)` : "";
    return {
      ok: true,
      text: `Działa: konto serwisowe widzi produkty w Merchant Center ${merchantId}${sample}. Sprawdzimy je przy najbliższej synchronizacji Google Ads (co 30 min), potem co ok. 6 godzin.`,
    };
  }
  const message = merchantAccessMessage(res.failure.access, { projectId: setup.projectId, envVar: setup.envVar });
  const detail = res.failure.detail && res.failure.access !== "no_key" ? ` Google: ${res.failure.detail}` : "";
  return { ok: false, text: `${message}${detail}` };
}

async function hasGoogleAds(clientId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("integrations")
    .select("provider")
    .eq("client_id", clientId)
    .eq("provider", "google_ads")
    .maybeSingle();
  return !!data;
}

/**
 * Save (or clear, with an empty field) the Merchant Center id, then check
 * it at once. A changed or cleared id drops the old snapshot, so a card
 * about the previous account never outlives the change.
 */
export async function saveMerchantId(clientSlug: string, raw: string): Promise<MerchantActionResult> {
  const access = await requireAgencyClientAccess(String(clientSlug));
  if (!access.ok) return { ok: false, text: "Brak dostępu." };
  const admin = createAdminClient();
  const typed = String(raw ?? "").trim();
  const { config } = await savedConfig(access.clientId);

  if (!typed) {
    await Promise.all([
      deleteSyncState(admin, access.clientId, MERCHANT_CONFIG_KEY),
      deleteSyncState(admin, access.clientId, MERCHANT_STATUS_KEY),
    ]);
    revalidateTag(clientDataTag(access.clientId));
    revalidatePath(`/${clientSlug}/settings`);
    return { ok: true, text: "Usunięto ID Merchant Center - nie sprawdzamy już produktów tego klienta.", saved: null };
  }
  const merchantId = normalizeMerchantId(typed);
  if (!merchantId) return { ok: false, text: INVALID_ID };

  const written = await writeSyncState(admin, access.clientId, MERCHANT_CONFIG_KEY, {
    merchantId,
    savedAt: new Date().toISOString(),
    savedBy: access.user.email ?? null,
  });
  if (!written) return { ok: false, text: "Nie udało się zapisać - spróbuj ponownie za chwilę." };
  if (config?.merchantId !== merchantId) {
    await deleteSyncState(admin, access.clientId, MERCHANT_STATUS_KEY);
    revalidateTag(clientDataTag(access.clientId));
  }
  console.info(`[settings] merchant center id for client ${access.clientId} saved by ${access.user.email ?? access.user.id}`);

  const [check, googleAds] = await Promise.all([probe(access.clientId, merchantId, true), hasGoogleAds(access.clientId)]);
  const noAds = googleAds
    ? ""
    : " Uwaga: klient nie ma połączonego Google Ads, a produkty sprawdzamy razem z jego synchronizacją.";
  revalidatePath(`/${clientSlug}/settings`);
  return { ok: check.ok, text: `Zapisano. ${check.text}${noAds}`, saved: merchantId };
}

/** "Sprawdź": the id in the field (else the saved one), without saving anything else. */
export async function checkMerchantId(clientSlug: string, raw: string): Promise<MerchantActionResult> {
  const access = await requireAgencyClientAccess(String(clientSlug));
  if (!access.ok) return { ok: false, text: "Brak dostępu." };
  const { config } = await savedConfig(access.clientId);
  const typed = String(raw ?? "").trim();
  const merchantId = typed ? normalizeMerchantId(typed) : config?.merchantId ?? null;
  if (!merchantId) return { ok: false, text: typed ? INVALID_ID : "Wpisz ID Merchant Center." };
  const isSaved = config?.merchantId === merchantId;
  const check = await probe(access.clientId, merchantId, isSaved);
  revalidatePath(`/${clientSlug}/settings`);
  if (!isSaved && check.ok) return { ...check, text: `${check.text} To ID nie jest jeszcze zapisane - kliknij „Zapisz”.` };
  return check;
}

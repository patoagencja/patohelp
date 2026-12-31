import type { SupabaseClient } from "@supabase/supabase-js";

import type { VisibleAsset } from "@/lib/connections/attach";
import { assetKey, formatGoogleCustomerId, type ConnectionProvider } from "@/lib/connections/ids";
import {
  agencyBusinessId,
  agencyMccId,
  loadGoogleIdentity,
  loadMetaIdentity,
} from "@/lib/connections/identities";
import { describeError, isServiceAccountMessage, isTokenError } from "@/lib/integrations/errors";
import {
  describeGa4Error,
  getServiceAccountEmail,
  listAccessiblePropertiesPaged,
  verifyPropertyAccess,
  type Ga4ServiceAccountCredentials,
} from "@/lib/integrations/ga4";
import {
  adsServiceAccountConfigured,
  adsServiceAccountCredentials,
  GoogleAdsServiceAccountError,
  listAgencyCustomers,
  probeCustomerViaServiceAccount,
  type GoogleAdsAccount,
} from "@/lib/integrations/google-ads";
import {
  getAdAccountIfReadable,
  listAllAdAccounts,
  listBusinessAdAccounts,
  MetaThrottledError,
} from "@/lib/integrations/meta-ads";

// What the agency identity of a platform can read right now. Called only from
// explicit actions ("Sprawdź", "Zapisz") and the reminder cron - never on page
// load. The full answer stays on the server: what a viewer gets to see is
// decided by classifyCheck (lib/connections/attach.ts).

/** The agency hasn't set this identity up (env var or token missing). */
export class IdentityMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityMissingError";
  }
}

/**
 * Can't tell right now (limits, a dead agency token, the platform down, an
 * unfinished service-account setup). `message` is safe for a client;
 * `agencyMessage`, when set, is the technical version with the fix.
 */
export class IdentityUnavailableError extends Error {
  readonly agencyMessage: string | null;
  constructor(message: string, agencyMessage: string | null = null) {
    super(message);
    this.name = "IdentityUnavailableError";
    this.agencyMessage = agencyMessage;
  }
}

/** What a client reads when the agency's own service-account setup is the problem. */
const SETUP_PENDING =
  "Nie udało się teraz sprawdzić dostępu - agencja kończy konfigurację po swojej stronie. Spróbujcie ponownie później albo napiszcie do nas.";

export interface Visibility {
  /** Readable assets by asset key. */
  visible: Map<string, VisibleAsset>;
  /** The listing ran to its end: an asset missing from it is really not readable. */
  complete: boolean;
  /** Meta: ad accounts shared with our business but not assigned to the system user; null = unknown. */
  unassigned: Map<string, string | null> | null;
  /** The credentials to store for a client connected through this identity. */
  credentials: Record<string, unknown>;
  /** Display name of the identity (Meta system user), for the agency's instructions. */
  identityName: string | null;
}

/** Probing one by one beats listing for a few ids; past this, one listing is cheaper. */
const PROBE_MAX = 10;
const META_ACCOUNT_STATUS: Record<number, string> = {
  2: "wyłączone",
  3: "zaległa płatność",
  7: "weryfikacja",
  9: "okres karencji",
  100: "zamykane",
  101: "zamknięte",
};

function unavailable(err: unknown, platform: string): IdentityMissingError | IdentityUnavailableError {
  if (err instanceof IdentityMissingError || err instanceof IdentityUnavailableError) return err;
  if (err instanceof MetaThrottledError) {
    return new IdentityUnavailableError("Meta chwilowo ogranicza zapytania - spróbuj ponownie za kilka minut.");
  }
  const message = describeError(err);
  // A service-account refusal (key, project, API, MCC access) is the
  // agency's setup: the client gets no jargon, the agency the fix.
  if (err instanceof GoogleAdsServiceAccountError || isServiceAccountMessage(message)) {
    return new IdentityUnavailableError(SETUP_PENDING, message);
  }
  if (isTokenError(message)) {
    return new IdentityUnavailableError(
      `Dostęp agencji do ${platform} wygasł albo został odwołany - agencja musi go odnowić. Napiszcie do nas, jeśli to potrwa.`
    );
  }
  console.error(`[connections] ${platform} check failed`, message);
  return new IdentityUnavailableError("Nie udało się teraz sprawdzić - spróbuj ponownie za chwilę.");
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

async function metaVisibility(
  admin: SupabaseClient,
  opts: { ids: string[]; listAll: boolean }
): Promise<Visibility> {
  const identity = await loadMetaIdentity(admin).catch((err) => {
    throw unavailable(err, "Meta");
  });
  const business = agencyBusinessId();
  if (!identity || !business) {
    throw new IdentityMissingError(
      "Agencja nie ustawiła jeszcze stałego połączenia z Meta (użytkownik systemowy w Business Managerze)."
    );
  }
  const token = identity.access_token;
  try {
    const visible = new Map<string, VisibleAsset>();
    let complete = false;
    const asAsset = (a: { id: string; name: string; currency: string; account_status: number }): VisibleAsset => ({
      id: a.id,
      name: a.name,
      currency: a.currency || null,
      status: META_ACCOUNT_STATUS[a.account_status] ?? null,
    });
    if (opts.listAll || opts.ids.length > PROBE_MAX) {
      const listed = await listAllAdAccounts(token);
      for (const a of listed.accounts) visible.set(assetKey(a.id), asAsset(a));
      complete = listed.complete;
    } else {
      const found = await pool(opts.ids, 4, (id) => getAdAccountIfReadable(token, id));
      for (const a of found) if (a) visible.set(assetKey(a.id), asAsset(a));
    }
    // Our business has it (shared with us, or our own) but the system user
    // can't read it = the agency must assign it. Asked only when it can matter.
    let unassigned: Map<string, string | null> | null = null;
    const needShares = opts.listAll || opts.ids.some((id) => !visible.has(assetKey(id)));
    if (needShares) {
      const shared = await listBusinessAdAccounts(token, business).catch(() => null);
      if (shared) {
        unassigned = new Map();
        for (const a of shared.accounts) {
          const k = assetKey(a.id);
          if (!visible.has(k)) unassigned.set(k, a.name);
        }
      }
    }
    return {
      visible,
      complete,
      unassigned,
      credentials: identity as unknown as Record<string, unknown>,
      identityName: identity.identity?.name ?? null,
    };
  } catch (err) {
    throw unavailable(err, "Meta");
  }
}

function googleAsset(a: GoogleAdsAccount & { status?: string | null }): VisibleAsset {
  return {
    id: a.id,
    name: a.name,
    currency: a.currency || null,
    timezone: a.timezone || null,
    loginCustomerId: a.login_customer_id ?? null,
    status: a.status ? "nieaktywne" : null,
  };
}

/**
 * Google Ads through the agency service account (added once to the agency
 * MCC). The agency's listing reads the MCC's client accounts in one query;
 * a few typed / stored ids are probed one by one instead - the agency MCC
 * as login-customer-id first, then direct access.
 */
async function googleServiceAccountVisibility(opts: { ids: string[]; listAll: boolean }): Promise<Visibility> {
  const credentials = adsServiceAccountCredentials();
  if (!credentials) throw new IdentityMissingError("Agencja nie ustawiła jeszcze konta serwisowego Google Ads.");
  const mcc = agencyMccId();
  const visible = new Map<string, VisibleAsset>();
  let complete = false;
  try {
    if (opts.listAll || opts.ids.length > PROBE_MAX) {
      const { accounts, mccReachable } = await listAgencyCustomers(credentials, mcc);
      if (opts.listAll && mcc && !mccReachable) {
        throw new IdentityUnavailableError(
          SETUP_PENDING,
          `Konto serwisowe ${credentials.client_email ?? ""} nie ma dostępu do MCC ${formatGoogleCustomerId(mcc)} - dodaj je w Google Ads (instrukcja: Ustawienia → Połączenia bez rozłączeń → Google Ads: konto serwisowe).`
        );
      }
      for (const a of accounts) visible.set(assetKey(a.id), googleAsset(a));
      complete = mccReachable;
    }
    const toProbe = opts.ids.filter((id) => !visible.has(assetKey(id))).slice(0, PROBE_MAX);
    await pool(toProbe, 3, async (id) => {
      const probe = await probeCustomerViaServiceAccount(id);
      if (probe.readable) visible.set(assetKey(probe.account.id), googleAsset(probe.account));
    });
    return {
      visible,
      complete,
      unassigned: null,
      credentials: { ...credentials },
      identityName: credentials.client_email ?? null,
    };
  } catch (err) {
    throw unavailable(err, "Google Ads");
  }
}

async function googleVisibility(admin: SupabaseClient, opts: { ids: string[]; listAll: boolean }): Promise<Visibility> {
  // The service account, when set up, is THE Google Ads identity: Google
  // blocks the unverified OAuth app, so the refresh token can't be renewed.
  if (adsServiceAccountConfigured()) return googleServiceAccountVisibility(opts);
  const mcc = agencyMccId();
  const identity = mcc
    ? await loadGoogleIdentity(admin).catch((err) => {
        throw unavailable(err, "Google Ads");
      })
    : null;
  if (!identity || !mcc) {
    throw new IdentityMissingError(
      "Agencja nie ustawiła jeszcze stałego połączenia z Google Ads (konto menedżera i konto Google agencji)."
    );
  }
  try {
    const { accounts, mccReachable } = await listAgencyCustomers(identity.refresh_token, mcc);
    if (!mccReachable) {
      throw new IdentityUnavailableError(
        "Konto Google agencji nie ma teraz dostępu do konta menedżera - agencja musi połączyć je ponownie."
      );
    }
    const visible = new Map<string, VisibleAsset>();
    for (const a of accounts) visible.set(assetKey(a.id), googleAsset(a));
    return {
      visible,
      complete: true,
      unassigned: null,
      credentials: identity as unknown as Record<string, unknown>,
      identityName: identity.account_email ?? null,
    };
  } catch (err) {
    throw unavailable(err, "Google Ads");
  }
}

async function ga4Visibility(opts: { ids: string[]; listAll: boolean }): Promise<Visibility> {
  const email = getServiceAccountEmail();
  if (!email) {
    throw new IdentityMissingError("Agencja nie ustawiła jeszcze konta usługi Google Analytics.");
  }
  const credentials: Ga4ServiceAccountCredentials = { mode: "service_account", client_email: email };
  const visible = new Map<string, VisibleAsset>();
  try {
    const listed = await listAccessiblePropertiesPaged(credentials);
    for (const p of listed.properties) {
      visible.set(assetKey(p.propertyId), { id: p.propertyId, name: p.displayName, group: p.accountName || null });
    }
    return { visible, complete: listed.complete, unassigned: null, credentials: { ...credentials }, identityName: email };
  } catch (err) {
    // A sign-in refusal (delegation not authorised yet, a dead key) fails
    // the reports too: say so to the agency, nothing technical to clients.
    const mapped = describeGa4Error(err, credentials);
    if (isServiceAccountMessage(mapped)) throw new IdentityUnavailableError(SETUP_PENDING, mapped);
    // The Admin API (property list) may be off in the service account's
    // project while the Data API works: then check the given ids with a
    // one-row report, as the Ustawienia flow always has.
    if (opts.listAll || !opts.ids.length) {
      console.error("[connections] GA4 property list failed", describeError(err));
      throw new IdentityUnavailableError(
        "Nie udało się pobrać listy usług GA4 przez konto usługi - włącz Google Analytics Admin API w projekcie konta usługi."
      );
    }
  }
  await pool(opts.ids.slice(0, PROBE_MAX), 3, async (id) => {
    try {
      await verifyPropertyAccess(credentials, id);
      visible.set(assetKey(id), { id, name: null });
    } catch {
      // Not readable (or not a property).
    }
  });
  return { visible, complete: false, unassigned: null, credentials: { ...credentials }, identityName: email };
}

/**
 * What the platform's agency identity reads. `ids`: the assets the caller
 * cares about (typed + selected); `listAll`: the agency's full listing.
 */
export async function readVisibility(
  admin: SupabaseClient,
  provider: ConnectionProvider,
  opts: { ids: string[]; listAll: boolean }
): Promise<Visibility> {
  if (provider === "meta_ads") return metaVisibility(admin, opts);
  if (provider === "google_ads") return googleVisibility(admin, opts);
  return ga4Visibility(opts);
}

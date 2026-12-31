// Google Merchant Center through the Merchant API (products sub-API, v1),
// signed in as the agency's service account - no user OAuth: Google's
// consent screen is blocked for this app, and a service account added to a
// Merchant Center as a user needs no invite to accept.
//
// The Content API for Shopping (v2.1) was retired by Google in favour of the
// Merchant API, and the googleapis package only ships Merchant API v1beta
// (also on its way out), so the calls are plain REST with an access token
// from googleapis' own JWT client: no new dependency, and the request shape
// is the documented v1 one. A host that only knows v1beta answers 404
// without a JSON body; then v1beta is asked once.
//
// Called by the Google Ads cron (merchant-sync.ts) and the agency's
// "Sprawdź" in Ustawienia - never on page load.
import { google } from "googleapis";

import {
  classifyMerchantError,
  PAGE_SIZE,
  parseMerchantPage,
  type MerchantFailure,
  type MerchantOffer,
} from "@/lib/integrations/merchant-status";
import {
  ADS_SERVICE_ACCOUNT_ENV,
  jwtOptions,
  readServiceAccountKeyFrom,
  serviceAccountTokenProblem,
} from "@/lib/integrations/service-account-key";

/** Read-only is not a Merchant API scope: `content` is what products.list asks for. */
export const MERCHANT_SCOPE = "https://www.googleapis.com/auth/content";
const HOST = "https://merchantapi.googleapis.com";

/**
 * Only what the scan reads (partial response): a 1000-product page shrinks
 * from megabytes to tens of kilobytes. Per version, because v1 renamed
 * `attributes` to `productAttributes`; a mask Google refuses is dropped.
 */
const FIELDS: Record<ApiVersion, string> = {
  v1: "products(offerId,productAttributes(title,link,availability),productStatus(destinationStatuses,itemLevelIssues)),nextPageToken",
  v1beta: "products(offerId,channel,attributes(title,link,availability),productStatus(destinationStatuses,itemLevelIssues)),nextPageToken",
};

type ApiVersion = "v1" | "v1beta";

// Learned per warm instance: a version without the endpoint, a mask refused.
let version: ApiVersion = "v1";
const maskRefused = new Set<ApiVersion>();

/**
 * The same key as Google Ads (GOOGLE_ADS_SERVICE_ACCOUNT_JSON, else
 * GOOGLE_SERVICE_ACCOUNT_JSON): one address for the agency to hand out, and
 * its Cloud project is where Merchant API gets switched on.
 */
function readKey() {
  return readServiceAccountKeyFrom(process.env, ADS_SERVICE_ACCOUNT_ENV);
}

export interface MerchantServiceAccountSetup {
  configured: boolean;
  /** The address shops add in Merchant Center → Ludzie i dostęp. */
  email: string | null;
  projectId: string | null;
  envVar: string | null;
  problem: "missing" | "invalid" | null;
}

/** The service account as configured in env - no secrets, no API call. */
export function merchantServiceAccountSetup(): MerchantServiceAccountSetup {
  const lookup = readKey();
  return {
    configured: !!lookup.key,
    email: lookup.key?.client_email ?? null,
    projectId: lookup.key?.project_id ?? null,
    envVar: lookup.envVar,
    problem: lookup.problem,
  };
}

// One JWT client per warm instance: it caches its access token.
let jwtClient: InstanceType<typeof google.auth.JWT> | null = null;

async function accessToken(): Promise<{ token: string } | { failure: MerchantFailure }> {
  const lookup = readKey();
  if (!lookup.key) {
    return {
      failure: { access: "no_key", transient: false, badPageToken: false, detail: lookup.envVar ? `${lookup.envVar} nieczytelna` : "brak klucza" },
    };
  }
  jwtClient ??= new google.auth.JWT(jwtOptions(lookup.key, MERCHANT_SCOPE, null));
  try {
    const { token } = await jwtClient.getAccessToken();
    if (!token) throw new Error("Google returned no access_token for the service account");
    return { token };
  } catch (err) {
    jwtClient = null;
    const message = err instanceof Error ? err.message : String(err);
    const problem = serviceAccountTokenProblem(message, null);
    return {
      failure: {
        access: problem === "key_invalid" ? "key_invalid" : "error",
        transient: problem !== "key_invalid",
        badPageToken: false,
        detail: message.slice(0, 300),
      },
    };
  }
}

export type MerchantPageResult =
  | { ok: true; offers: MerchantOffer[]; nextPageToken: string | null }
  | { ok: false; failure: MerchantFailure };

async function getJson(url: string, token: string, timeoutMs: number): Promise<{ status: number; body: unknown; json: boolean }> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
  });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text), json: true };
  } catch {
    return { status: res.status, body: text, json: false };
  }
}

/** A token Google didn't hand over within the call's time: passing trouble. */
const TOKEN_LATE: MerchantFailure = {
  access: "error",
  transient: true,
  badPageToken: false,
  detail: "Google nie wydał tokenu w wyznaczonym czasie",
};

/** `work`, or `late` once `ms` have passed (the late answer is ignored). */
function within<T, L>(work: Promise<T>, ms: number, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<L>((resolve) => {
      timer = setTimeout(() => resolve(late), Math.max(0, ms));
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * One page of the account's products (offer id, title, link, availability,
 * statuses and item issues). `timeoutMs` caps the whole call - the token
 * and every request in it (a first call may ask a second API version or
 * again without the field mask): the cron gives it what is left of its
 * time, and three requests of `timeoutMs` each ran past it. A timeout or a
 * network error is passing trouble.
 */
export async function listMerchantProducts(
  merchantId: string,
  opts: { pageToken?: string | null; pageSize?: number; timeoutMs: number }
): Promise<MerchantPageResult> {
  const deadline = Date.now() + opts.timeoutMs;
  const auth = await within(accessToken(), opts.timeoutMs, { failure: TOKEN_LATE });
  if ("failure" in auth) return { ok: false, failure: auth.failure };
  const ask = async (v: ApiVersion, mask: boolean) => {
    const left = deadline - Date.now();
    // Caught below as passing trouble, like a request that timed out.
    if (left < 1000) throw new Error("TimeoutError: no time left for another request");
    const params = new URLSearchParams({ pageSize: String(opts.pageSize ?? PAGE_SIZE) });
    if (opts.pageToken) params.set("pageToken", opts.pageToken);
    if (mask) params.set("fields", FIELDS[v]);
    return getJson(`${HOST}/products/${v}/accounts/${encodeURIComponent(merchantId)}/products?${params}`, auth.token, left);
  };
  try {
    let v = version;
    let res = await ask(v, !maskRefused.has(v));
    // No such method on this host (HTML 404, not a JSON NOT_FOUND): the other version.
    if (res.status === 404 && !res.json && v === "v1") {
      v = "v1beta";
      res = await ask(v, !maskRefused.has(v));
      if (res.status !== 404 || res.json) version = v;
    }
    // A field mask Google doesn't accept: ask without it from now on.
    if (res.status === 400 && /field selection|field ?mask|cannot find field|unknown field/i.test(JSON.stringify(res.body)) && !maskRefused.has(v)) {
      maskRefused.add(v);
      res = await ask(v, false);
    }
    if (res.status >= 200 && res.status < 300) {
      const page = parseMerchantPage(res.body);
      return { ok: true, offers: page.offers, nextPageToken: page.nextPageToken };
    }
    return { ok: false, failure: classifyMerchantError(res.status, res.body) };
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { ok: false, failure: { access: "error", transient: true, badPageToken: false, detail: message.slice(0, 300) } };
  }
}

export type MerchantProbe =
  | { ok: true; sampleTitle: string | null }
  | { ok: false; failure: MerchantFailure };

/** "Sprawdź": one product of the account, as the service account. */
export async function probeMerchantAccess(merchantId: string): Promise<MerchantProbe> {
  const res = await listMerchantProducts(merchantId, { pageSize: 1, timeoutMs: 12_000 });
  if (!res.ok) return res;
  return { ok: true, sampleTitle: res.offers[0]?.title ?? null };
}

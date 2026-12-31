import { subDays } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";

import { decrypt } from "@/lib/integrations/encryption";
import { createFxConverter, normalizeCurrency, type FxConverter } from "@/lib/integrations/fx";
import { describeError } from "@/lib/integrations/errors";
import {
  getAdGroupMetrics,
  getCampaignAdGroupList,
  rememberManagerLogins,
  type GoogleAdsAuth,
} from "@/lib/integrations/google-ads";
import { adsAuthKind } from "@/lib/integrations/google-ads-auth";
import { hasClicksAllColumnStrict, intOrZero } from "@/lib/integrations/link-clicks";
import { extractConversions, getAdsetInsights, getCampaignAdsetList } from "@/lib/integrations/meta-ads";
import type { createAdminClient } from "@/lib/supabase/admin";

/**
 * Ad set (Meta) / ad group (Google) daily delivery into ads_adset_daily
 * (migration 0033), for ad set goals and the goal form's picker. Runs in its
 * own cron (refresh-adsets) and on demand from the goal form: as a side job
 * of the campaign crons it never started on a big account (OLX), whose
 * campaign backfill used up the whole time budget first. Skipped entirely
 * until the table exists.
 */

type AdminClient = ReturnType<typeof createAdminClient>;
type Provider = "meta_ads" | "google_ads";

const WARSAW_TZ = "Europe/Warsaw";
/** Default window: enough for the picker (60 days is read) and most goals. */
const BASE_DAYS = 35;
/** Older running goals widen the window, but never past this. */
const MAX_DAYS = 120;
/** Warsaw hour of the once-a-day full re-pull (late conversions, edits). */
const FULL_REFRESH_HOUR = 5;
const UPSERT_CHUNK = 500;

const day = (d: Date) => formatInTimeZone(d, WARSAW_TZ, "yyyy-MM-dd");
const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** False until migration 0033 has run (probe, like the other optional tables). */
export async function hasAdsetTable(admin: AdminClient): Promise<boolean> {
  const probe = await admin.from("ads_adset_daily").select("client_id").limit(1);
  return !probe.error;
}

/**
 * The days to (re)pull for one client + provider. The full window - last 35
 * days, or since the earliest running/upcoming goal if earlier (max 120) -
 * on the first run, whenever its first week has no rows yet (backfill, or a
 * goal reaching further back), and once a day; otherwise just the last 3
 * days, which keeps the half-hourly cron cheap. Meta also gets the full
 * window while it still holds rows from before migration 0034 (clicks_all
 * NULL = clicks (all), not link clicks), so goals compare like with like.
 */
export async function adsetSyncWindow(
  admin: AdminClient,
  clientId: string,
  provider: Provider,
  now = new Date(),
  full = false,
  withClicksAll = false
): Promise<{ since: string; until: string }> {
  const until = day(now);
  let since = day(subDays(now, BASE_DAYS - 1));
  const floor = day(subDays(now, MAX_DAYS - 1));

  const { data: goals } = await admin
    .from("campaign_flights")
    .select("start_date")
    .eq("client_id", clientId)
    .gte("end_date", plusDays(until, -3))
    .order("start_date", { ascending: true })
    .limit(1);
  const earliest = (goals?.[0]?.start_date as string | undefined) ?? null;
  if (earliest && earliest < since) since = earliest < floor ? floor : earliest;

  const hour = Number(formatInTimeZone(now, WARSAW_TZ, "H"));
  if (full || hour === FULL_REFRESH_HOUR) return { since, until };

  const { data: head } = await admin
    .from("ads_adset_daily")
    .select("date")
    .eq("client_id", clientId)
    .eq("provider", provider)
    .gte("date", since)
    .lte("date", plusDays(since, 6))
    .limit(1);
  if (!head || head.length === 0) return { since, until };

  if (withClicksAll && provider === "meta_ads") {
    const { data: stale } = await admin
      .from("ads_adset_daily")
      .select("date")
      .eq("client_id", clientId)
      .eq("provider", provider)
      .gte("date", since)
      .is("clicks_all", null)
      .limit(1);
    if (stale && stale.length > 0) return { since, until };
  }

  return { since: plusDays(until, -2), until };
}

/**
 * PLN per unit of an account's currency on a day: 1 for złoty (and for an
 * account whose currency was never recorded - same rule as the campaign
 * sync), null when NBP has no rate (the row is then skipped, never stored
 * as złoty).
 */
async function plnRate(fx: FxConverter, currency: string | null, day: string): Promise<number | null> {
  if (!currency || currency === "PLN") return 1;
  return fx.rate(currency, day);
}

async function upsertChunks(admin: AdminClient, rows: Record<string, unknown>[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK);
    const { error } = await admin
      .from("ads_adset_daily")
      .upsert(chunk, { onConflict: "client_id,provider,adset_id,date" });
    if (error) throw new Error(error.message);
    written += chunk.length;
  }
  return written;
}

export interface AdsetSyncResult {
  written: number;
  /** Human-readable failures (account + API message), for the form and logs. */
  errors: string[];
}

/**
 * After a clean full pass over [since, until], pre-0034 Meta rows that Meta no
 * longer returns (deleted ad sets) would keep clicks_all NULL and force the
 * full window on every run. Close them with clicks_all = their stored clicks.
 * Upserting only the key columns + clicks_all leaves the rest untouched.
 */
async function closeStaleAdsetClickRows(
  admin: AdminClient,
  clientId: string,
  since: string,
  until: string
): Promise<void> {
  const { data, error } = await admin
    .from("ads_adset_daily")
    .select("adset_id, date, clicks")
    .eq("client_id", clientId)
    .eq("provider", "meta_ads")
    .gte("date", since)
    .lte("date", until)
    .is("clicks_all", null)
    .limit(1000);
  if (error || !data || data.length === 0) return;
  try {
    await upsertChunks(
      admin,
      data.map((r) => ({
        client_id: clientId,
        provider: "meta_ads",
        adset_id: r.adset_id as string,
        date: r.date as string,
        clicks_all: Number(r.clicks ?? 0),
      }))
    );
  } catch (err) {
    console.warn("[adset-sync] closing stale click rows failed", describeError(err));
  }
}

/** Meta: ad set insights per selected account. */
export async function syncMetaAdsets(
  admin: AdminClient,
  clientId: string,
  accessToken: string,
  accountIds: string[],
  shouldStop: () => boolean,
  campaignId?: string,
  /** Migration 0034 ran (probed when omitted). */
  withClicksAll?: boolean,
  /** Exact days to pull (the goal pass: from the goal's start). */
  windowOverride?: { since: string; until: string },
  /** Account currency saved at connect time, per account id. */
  currencies: Record<string, string | undefined> = {}
): Promise<AdsetSyncResult> {
  const clicksAll = withClicksAll ?? (await hasClicksAllColumnStrict(admin, "ads_adset_daily"));
  const fx = createFxConverter();
  // One campaign on demand: always the full window, it is a handful of calls.
  const { since, until } =
    windowOverride ??
    (await adsetSyncWindow(admin, clientId, "meta_ads", new Date(), !!campaignId, clicksAll));
  const result: AdsetSyncResult = { written: 0, errors: [] };
  for (const accountId of accountIds) {
    if (shouldStop()) break;
    try {
      const insights = await getAdsetInsights(accessToken, accountId, since, until, shouldStop, campaignId);
      const now = new Date().toISOString();
      // Spend in złoty like every other table: a EUR account's ad set goal
      // compared euros with a złoty target.
      const currency = normalizeCurrency(currencies[accountId]);
      const rated: Array<{ r: (typeof insights)[number]; rate: number }> = [];
      for (const r of insights) {
        const rate = await plnRate(fx, currency, r.date);
        if (rate === null) continue;
        rated.push({ r, rate });
      }
      if (rated.length < insights.length) result.errors.push(`Meta ${accountId}: brak kursu NBP ${currency}`);
      result.written += await upsertChunks(
        admin,
        rated.map(({ r, rate }) => ({
          client_id: clientId,
          provider: "meta_ads",
          account_id: accountId,
          campaign_id: r.campaign_id || null,
          campaign_name: r.campaign_name || null,
          adset_id: r.adset_id,
          adset_name: r.adset_name || null,
          date: r.date,
          spend_minor_units: Math.round(parseFloat(r.spend || "0") * rate * 100) || 0,
          impressions: parseInt(r.impressions, 10) || 0,
          // Link clicks in `clicks` once 0034 ran; before it, clicks (all)
          // exactly as always.
          ...(clicksAll
            ? { clicks: intOrZero(r.link_clicks), clicks_all: intOrZero(r.clicks) }
            : { clicks: intOrZero(r.clicks) }),
          reach: r.reach != null ? parseInt(r.reach, 10) || null : null,
          conversions: extractConversions(r.actions),
          updated_at: now,
        }))
      );
    } catch (err) {
      // One account failing must not stop the others (or the cron).
      result.errors.push(`Meta ${accountId}: ${describeError(err)}`);
    }
  }
  // Only after a complete pass: a single campaign's fetch, a failed account
  // or a time-budget cut leaves rows that a later run will still re-pull.
  if (clicksAll && !campaignId && result.errors.length === 0 && !shouldStop()) {
    await closeStaleAdsetClickRows(admin, clientId, since, until);
  }
  return result;
}

/** Google: ad group metrics per selected account. */
export async function syncGoogleAdGroups(
  admin: AdminClient,
  clientId: string,
  /** Refresh token or the stored blob (service account included). */
  auth: GoogleAdsAuth,
  accounts: Array<{ id: string; video_only?: boolean; currency?: string }>,
  shouldStop: () => boolean,
  campaignId?: string,
  /** Migration 0034 ran (probed when omitted). */
  withClicksAll?: boolean,
  /** Exact days to pull (the goal pass: from the goal's start). */
  windowOverride?: { since: string; until: string }
): Promise<AdsetSyncResult> {
  const clicksAll = withClicksAll ?? (await hasClicksAllColumnStrict(admin, "ads_adset_daily"));
  const fx = createFxConverter();
  const { since, until } =
    windowOverride ?? (await adsetSyncWindow(admin, clientId, "google_ads", new Date(), !!campaignId));
  const result: AdsetSyncResult = { written: 0, errors: [] };
  for (const account of accounts) {
    if (shouldStop()) break;
    try {
      const metrics = await getAdGroupMetrics(
        auth,
        account.id,
        since,
        until,
        account.video_only === true,
        campaignId
      );
      const now = new Date().toISOString();
      const currency = normalizeCurrency(account.currency);
      const rated: Array<{ m: (typeof metrics)[number]; rate: number }> = [];
      for (const m of metrics) {
        if (!m.ad_group_id) continue;
        const rate = await plnRate(fx, currency, m.date);
        if (rate === null) continue;
        rated.push({ m, rate });
      }
      result.written += await upsertChunks(
        admin,
        rated.map(({ m, rate }) => ({
            client_id: clientId,
            provider: "google_ads",
            account_id: account.id,
            campaign_id: m.campaign_id || null,
            campaign_name: m.campaign_name || null,
            adset_id: m.ad_group_id,
            adset_name: m.ad_group_name || null,
            date: m.date,
            spend_minor_units: Math.round((m.cost_micros / 10_000) * rate),
            impressions: m.impressions,
            clicks: m.clicks,
            // Google ad clicks are link-like already: both columns agree.
            ...(clicksAll ? { clicks_all: m.clicks } : {}),
            reach: null,
            conversions: m.conversions,
            updated_at: now,
          }))
      );
    } catch (err) {
      result.errors.push(`Google ${account.id}: ${describeError(err)}`);
    }
  }
  return result;
}

interface StoredAccount {
  id: string;
  currency?: string;
  selected?: boolean;
  video_only?: boolean;
}

/**
 * Every selected Meta/Google account of one client (or one provider, or one
 * campaign of it). Reads and decrypts the stored credentials itself so the
 * cron and the goal form share one path.
 */
export async function syncAdsetsForClient(
  admin: AdminClient,
  clientId: string,
  opts: {
    provider?: Provider;
    campaignId?: string;
    shouldStop?: () => boolean;
    /** Only these accounts (the one a goal's campaign runs in). */
    accountIds?: string[];
    window?: { since: string; until: string };
  } = {}
): Promise<AdsetSyncResult> {
  const shouldStop = opts.shouldStop ?? (() => false);
  const total: AdsetSyncResult = { written: 0, errors: [] };
  let withClicksAll: boolean;
  try {
    withClicksAll = await hasClicksAllColumnStrict(admin, "ads_adset_daily");
  } catch (probeErr) {
    // Unknown write shape: write nothing this time, the next run retries.
    total.errors.push(describeError(probeErr));
    return total;
  }
  const { data: integrations, error } = await admin
    .from("integrations")
    .select("provider, credentials_encrypted, account_ids")
    .eq("client_id", clientId)
    .in("provider", opts.provider ? [opts.provider] : ["meta_ads", "google_ads"]);
  if (error) {
    total.errors.push(error.message);
    return total;
  }
  for (const integration of integrations ?? []) {
    if (shouldStop()) break;
    const only = opts.accountIds?.length ? new Set(opts.accountIds.map(String)) : null;
    if (integration.provider === "google_ads") rememberManagerLogins(integration.account_ids);
    const accounts = ((integration.account_ids ?? []) as StoredAccount[]).filter(
      (a) => a.selected === true && (!only || only.has(String(a.id)))
    );
    if (!accounts.length) continue;
    try {
      const creds = JSON.parse(decrypt(integration.credentials_encrypted as string));
      const r =
        integration.provider === "meta_ads"
          ? await syncMetaAdsets(
              admin,
              clientId,
              creds.access_token,
              accounts.map((a) => a.id),
              shouldStop,
              opts.campaignId,
              withClicksAll,
              opts.window,
              Object.fromEntries(accounts.map((a) => [a.id, a.currency]))
            )
          : await syncGoogleAdGroups(
              admin,
              clientId,
              // The whole blob: a service account has no refresh_token.
              creds,
              accounts,
              shouldStop,
              opts.campaignId,
              withClicksAll,
              opts.window
            );
      total.written += r.written;
      total.errors.push(...r.errors);
    } catch (err) {
      total.errors.push(`${integration.provider}: ${describeError(err)}`);
    }
  }
  return total;
}

export interface ListedAdset {
  id: string;
  name: string;
  /** Polish delivery status for the picker, null when unknown. */
  status: string | null;
}

const META_STATUS: Record<string, string> = {
  ACTIVE: "aktywny",
  PAUSED: "wstrzymany",
  CAMPAIGN_PAUSED: "kampania wstrzymana",
  IN_PROCESS: "w przygotowaniu",
  WITH_ISSUES: "z problemami",
};
// The Google client returns enums as names or numbers depending on version.
const GOOGLE_STATUS: Record<string, string> = {
  ENABLED: "aktywna",
  "2": "aktywna",
  PAUSED: "wstrzymana",
  "3": "wstrzymana",
};

/**
 * Every ad set / ad group of one campaign straight from the platform's
 * structure - including the ones that never delivered, which the delivery
 * table (and so the goal picker) doesn't know about. Agency action only:
 * one or two light calls, never on page load.
 */
export async function listCampaignAdsets(
  admin: AdminClient,
  clientId: string,
  provider: Provider,
  campaignId: string
): Promise<{ adsets: ListedAdset[]; errors: string[] }> {
  const errors: string[] = [];
  const { data: integration, error } = await admin
    .from("integrations")
    .select("credentials_encrypted, account_ids")
    .eq("client_id", clientId)
    .eq("provider", provider)
    .maybeSingle();
  if (error || !integration) return { adsets: [], errors: [error?.message ?? "Brak integracji."] };
  let creds: { access_token?: string; refresh_token?: string; mode?: string };
  try {
    creds = JSON.parse(decrypt(integration.credentials_encrypted as string));
  } catch (err) {
    return { adsets: [], errors: [describeError(err)] };
  }

  if (provider === "meta_ads") {
    if (!creds.access_token) return { adsets: [], errors: ["Brak tokenu Meta."] };
    try {
      const list = await getCampaignAdsetList(creds.access_token, campaignId);
      return {
        adsets: list.map((a) => ({
          id: a.id,
          name: a.name,
          status: a.effective_status ? (META_STATUS[a.effective_status] ?? null) : null,
        })),
        errors,
      };
    } catch (err) {
      return { adsets: [], errors: [describeError(err)] };
    }
  }

  if (adsAuthKind(creds) === "missing") return { adsets: [], errors: ["Brak tokenu Google."] };
  // The campaign lives in one of the client's accounts (DRE has three):
  // ask each selected one, the others just return nothing.
  rememberManagerLogins(integration.account_ids);
  const accounts = ((integration.account_ids ?? []) as StoredAccount[]).filter((a) => a.selected === true);
  const settled = await Promise.allSettled(
    accounts.map((a) =>
      getCampaignAdGroupList(creds as GoogleAdsAuth, a.id, campaignId)
    )
  );
  const byId = new Map<string, ListedAdset>();
  settled.forEach((r, i) => {
    if (r.status === "rejected") {
      errors.push(`Google ${accounts[i].id}: ${describeError(r.reason)}`);
      return;
    }
    for (const g of r.value) {
      byId.set(g.id, { id: g.id, name: g.name, status: g.status ? (GOOGLE_STATUS[g.status] ?? null) : null });
    }
  });
  return { adsets: Array.from(byId.values()), errors };
}

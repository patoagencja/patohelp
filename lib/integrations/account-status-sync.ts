import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ADS_UPDATED_WITHIN_DAYS,
  accountStatusKey,
  dueAccounts,
  laterDay,
  mergeAccountStatus,
  metaAccountState,
  newestActiveDay,
  parseGoogleAds,
  parseGoogleCampaigns,
  parseMetaAds,
  readSnapshot,
  snapshotChanged,
  type AccountCheck,
  type AccountStatusSnapshot,
  type AdPlatform,
} from "@/lib/integrations/account-status";
import { describeError } from "@/lib/integrations/errors";
import { getAccountHealthRows, withQueryTimeout, type GoogleAdsAuth } from "@/lib/integrations/google-ads";
import { getAccountHealth, MetaThrottledError } from "@/lib/integrations/meta-ads";
import { readSyncState, writeSyncState } from "@/lib/integrations/sync-state";

// The sync side of "Problemy kont reklamowych": the refresh-ads-meta and
// refresh-ads-google crons call these once their fresh days (and history)
// are done, with a time budget. Each selected account is checked at most
// once per CHECK_EVERY_MS (about hourly), the longest-unchecked first, so a
// run cut short by its budget leaves the rest at the head of the next one.
// Never called on page load: the alert scan only reads the snapshot.

/** Meta accounts checked side by side (two light requests each). */
const META_CONCURRENCY = 4;
/** Per GAQL query of a health check: both are small, a slow one waits for the next run. */
const GOOGLE_QUERY_CAP_MS = 10_000;

export interface HealthStepResult {
  checked: number;
  failed: number;
  /** Meta said "too many calls": the step stopped (the caller decides who else stops). */
  throttled: MetaThrottledError | null;
  written: boolean;
}

interface StepBase {
  clientId: string;
  /** Selected account ids. */
  accountIds: string[];
  /** Account id -> name saved at connect time (fallback for the card). */
  names?: ReadonlyMap<string, string>;
  /** Warsaw today. */
  today: string;
  now?: Date;
  /** Account id -> newest Warsaw day this run saw it spend on. */
  spentOn?: ReadonlyMap<string, string>;
  /** The sync's own active-day cache (sync-state ActiveDayCache). */
  activeCache?: unknown;
  /** Whether another account may start (the caller's time budget). */
  open: () => boolean;
}

const addDaysIso = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The newest spend day of every selected account this run knows of. */
function spendDays(base: StepBase): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const id of base.accountIds) {
    out.set(id, laterDay(base.spentOn?.get(id) ?? null, newestActiveDay(base.activeCache, id)));
  }
  return out;
}

/**
 * The stored snapshot, or null with ok=false when the store can't be read
 * (then nothing is written: an empty snapshot would wipe the stored one).
 */
async function readPrev(
  admin: SupabaseClient,
  clientId: string,
  platform: AdPlatform
): Promise<{ ok: boolean; prev: AccountStatusSnapshot | null }> {
  const read = await readSyncState<unknown>(admin, clientId, accountStatusKey(platform));
  return { ok: read.ok, prev: read.ok ? readSnapshot(read.value, platform) : null };
}

async function save(
  admin: SupabaseClient,
  base: StepBase,
  platform: AdPlatform,
  prev: AccountStatusSnapshot | null,
  checks: AccountCheck[],
  extraSpend?: ReadonlyMap<string, string>
): Promise<boolean> {
  const spentOn = spendDays(base);
  for (const [id, day] of extraSpend ?? []) spentOn.set(id, laterDay(spentOn.get(id) ?? null, day));
  const next = mergeAccountStatus(prev, platform, checks, {
    selected: base.accountIds,
    nowIso: (base.now ?? new Date()).toISOString(),
    today: base.today,
    spentOn,
  });
  if (!snapshotChanged(prev, next)) return false;
  return writeSyncState(admin, base.clientId, accountStatusKey(platform), next);
}

/**
 * Meta: per due account, the account's status / disable reason and its
 * rejected or problem ads (getAccountHealth). A throttle stops the step
 * and is handed back; any other failure leaves that account due.
 */
export async function checkMetaAccountHealth(
  admin: SupabaseClient,
  base: StepBase & { accessToken: string }
): Promise<HealthStepResult> {
  const result: HealthStepResult = { checked: 0, failed: 0, throttled: null, written: false };
  const { ok, prev } = await readPrev(admin, base.clientId, "meta_ads");
  if (!ok) return result;
  const nowMs = (base.now ?? new Date()).getTime();
  const due = dueAccounts(base.accountIds, prev, nowMs);
  const updatedSince = Math.floor(nowMs / 1000) - ADS_UPDATED_WITHIN_DAYS * 86_400;
  const checks: AccountCheck[] = [];

  for (let i = 0; i < due.length && !result.throttled; i += META_CONCURRENCY) {
    if (!base.open()) break;
    const batch = due.slice(i, i + META_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((id) => getAccountHealth(base.accessToken, id, updatedSince)));
    for (const [j, r] of settled.entries()) {
      const id = batch[j];
      if (r.status === "rejected") {
        if (r.reason instanceof MetaThrottledError) {
          result.throttled = result.throttled ?? r.reason;
        } else {
          result.failed += 1;
          console.warn(`[account-status] meta ${id} check failed`, describeError(r.reason));
        }
        continue;
      }
      const { account, ads } = r.value;
      const { state, detail } = metaAccountState(account.account_status, account.disable_reason);
      checks.push({
        accountId: id,
        name: (typeof account.name === "string" && account.name) || base.names?.get(id) || null,
        state,
        statusDetail: detail,
        ads: ads ? parseMetaAds(ads) : null,
        budget: [],
      });
      result.checked += 1;
    }
  }

  result.written = await save(admin, base, "meta_ads", prev, checks);
  return result;
}

/**
 * Google: per due account, the campaign health and ad policy queries
 * (getAccountHealthRows), each capped at GOOGLE_QUERY_CAP_MS. A cancelled
 * account reads as closed; any other failure leaves the account due.
 */
export async function checkGoogleAccountHealth(
  admin: SupabaseClient,
  base: StepBase & { auth: GoogleAdsAuth; videoOnly?: ReadonlySet<string> }
): Promise<HealthStepResult> {
  const result: HealthStepResult = { checked: 0, failed: 0, throttled: null, written: false };
  const { ok, prev } = await readPrev(admin, base.clientId, "google_ads");
  if (!ok) return result;
  const nowMs = (base.now ?? new Date()).getTime();
  const checks: AccountCheck[] = [];
  // Spent within the last 7 days (the campaign query's window): a lower bound.
  const recent = new Map<string, string>();

  for (const id of dueAccounts(base.accountIds, prev, nowMs)) {
    if (!base.open()) break;
    const old = prev?.accounts?.[id];
    const name = base.names?.get(id) ?? old?.name ?? null;
    try {
      const rows = await withQueryTimeout(GOOGLE_QUERY_CAP_MS, () =>
        getAccountHealthRows(base.auth, id, base.videoOnly?.has(id) ?? false)
      );
      if (rows.notEnabled) {
        checks.push({
          accountId: id,
          name,
          state: "closed",
          statusDetail: "CUSTOMER_NOT_ENABLED (konto anulowane lub nieaktywne)",
          ads: [],
          budget: [],
        });
        result.checked += 1;
        continue;
      }
      const h = rows.campaigns ? parseGoogleCampaigns(rows.campaigns) : null;
      // No campaign row carries the customer's status: no spend in 7 days
      // (or the query failed). That proves no recovery from a suspension.
      const keepOld = old && old.state === "disabled";
      const state = h?.state ?? (keepOld ? old.state : "active");
      const statusDetail = h?.detail ?? (keepOld ? old.statusDetail : "customer.status ENABLED");
      if (h && h.costMicros > 0) recent.set(id, addDaysIso(base.today, -7));
      checks.push({
        accountId: id,
        name: h?.name ?? name,
        state,
        statusDetail,
        ads: rows.ads ? parseGoogleAds(rows.ads) : null,
        budget: h ? h.budget : null,
      });
      result.checked += 1;
    } catch (err) {
      result.failed += 1;
      console.warn(`[account-status] google ${id} check failed`, describeError(err));
    }
  }

  result.written = await save(admin, base, "google_ads", prev, checks, recent);
  return result;
}

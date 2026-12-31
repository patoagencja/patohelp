import { cache } from "react";

import { readAlertAdsWindow } from "@/lib/alerts/ads-window";
import { scanAnomalies, type Anomaly } from "@/lib/alerts/anomalies";
import { detectBudgetSpikes, type BudgetConfig } from "@/lib/alerts/budget";
import { isSiteDownSymptom } from "@/lib/alerts/data-flow";
import { attentionAlerts } from "@/lib/alerts/overview-story";
import { getSiteDownAlerts } from "@/lib/alerts/site-guard-read";
import { getLastSyncAt } from "@/lib/dashboard/context";
import type { DropDiagnosis } from "@/lib/diagnose/drop";
import { syncCached } from "@/lib/dashboard/sync-cache";
import { createAdminClient } from "@/lib/supabase/admin";

/** One scan of a client: its alerts and, when the key result dropped, why. */
export interface CurrentScan {
  alerts: Anomaly[];
  /** "Dlaczego spadło?" (lib/diagnose); null when nothing dropped. */
  diagnosis: DropDiagnosis | null;
}

/**
 * A scan where one detector failed: what the other found rides out of the
 * cache inside the error, so a half result is shown for this render but
 * never cached as the scan of this sync.
 */
class PartialAlertScan extends Error {
  readonly partialAlerts: Anomaly[];
  readonly partialDiagnosis: DropDiagnosis | null;
  constructor(alerts: Anomaly[], diagnosis: DropDiagnosis | null, cause: unknown) {
    super(`alert scan incomplete: ${(cause as Error)?.message ?? String(cause)}`);
    this.partialAlerts = alerts;
    this.partialDiagnosis = diagnosis;
  }
}

/** What a failed scan still carries (duck-typed: it crossed the cache). */
function partialScanOf(err: unknown): CurrentScan {
  const e = err as { partialAlerts?: unknown; partialDiagnosis?: unknown } | null;
  return {
    alerts: Array.isArray(e?.partialAlerts) ? (e.partialAlerts as Anomaly[]) : [],
    diagnosis: e?.partialDiagnosis && typeof e.partialDiagnosis === "object" ? (e.partialDiagnosis as DropDiagnosis) : null,
  };
}

/**
 * Every alert a client currently has: a website outage first (the site
 * guard, migration 0045), then budget spikes, then the
 * change-based anomalies. Same chain the overview and the Alerty page use
 * (the spike detector needs the client's caps from notification_settings).
 * React `cache` dedupes it within one request, so the header bell's count,
 * the overview's status and the Alerty page share a single scan; the scan
 * itself (five weeks of every campaign's rows - the weekday streaks compare
 * with the same weekday of the last four weeks - read once for both
 * detectors) is shared across requests until the next sync lands. The caps are read live and are part of the key,
 * so changing them in Ustawienia applies on the next render.
 *
 * One broken source never takes the others down: a detector that fails
 * leaves what the other found (uncached, retried on the next render), and
 * an outage card survives a failed scan. Only when nothing at all could be
 * said does it throw - the callers then show "not checked", never "all
 * clear".
 *
 * Callers MUST pass a client id resolved through RLS (getClientBySlug): the
 * scan reads with the service role.
 */
export const getCurrentAlerts = cache(async (clientId: string): Promise<Anomaly[]> => {
  return (await getCurrentScan(clientId)).alerts;
});

/**
 * "Dlaczego spadło?" for the client: the same cached scan as the alerts
 * (it reads the scan's own rows), null when the key result didn't drop.
 * Throws like getCurrentAlerts when the scan said nothing at all.
 */
export const getDropDiagnosis = cache(async (clientId: string): Promise<DropDiagnosis | null> => {
  return (await getCurrentScan(clientId)).diagnosis;
});

/** The alerts and the drop diagnosis of one scan (see getCurrentAlerts). */
const getCurrentScan = cache(async (clientId: string): Promise<CurrentScan> => {
  // The sync stamp (cache key) is read alongside the caps, not after them.
  void getLastSyncAt(clientId).catch(() => null);
  const admin = createAdminClient();
  const { data: notif } = await admin
    .from("notification_settings")
    .select(
      "daily_spend_cap_minor_units, account_daily_spend_cap_minor_units, spike_multiplier"
    )
    .eq("client_id", clientId)
    .maybeSingle();
  const budgetConfig: BudgetConfig = {
    campaignCap: (notif?.daily_spend_cap_minor_units as number | null) ?? null,
    accountCap: (notif?.account_daily_spend_cap_minor_units as number | null) ?? null,
    multiplier:
      notif?.spike_multiplier && Number(notif.spike_multiplier) > 0
        ? Number(notif.spike_multiplier)
        : 3,
  };
  // The website guard (Supabase checks the site every 5 min): a live
  // one-row read, outside the sync cache - an outage doesn't wait for a sync.
  const siteDown = getSiteDownAlerts(clientId);
  let scanned: CurrentScan;
  let failure: unknown = null;
  try {
    // "alerts-v2": the cached value became { alerts, diagnosis }.
    scanned = await syncCached(
      "alerts-v2",
      clientId,
      [budgetConfig.campaignCap, budgetConfig.accountCap, budgetConfig.multiplier],
      async () => {
        const db = createAdminClient();
        // One read of the five weeks both detectors look at. The bell and the
        // overview's status stream in after the page, so the scan takes the
        // background lane: it never queues the dashboard's own reads.
        const shared = readAlertAdsWindow(db, clientId, "background");
        const [spikes, anomalies] = await Promise.allSettled([
          detectBudgetSpikes(clientId, db, budgetConfig, shared),
          scanAnomalies(clientId, db, shared),
        ]);
        const found = [
          ...(spikes.status === "fulfilled" ? spikes.value : []),
          ...(anomalies.status === "fulfilled" ? anomalies.value.anomalies : []),
        ];
        const diagnosis = anomalies.status === "fulfilled" ? anomalies.value.diagnosis : null;
        const failed = spikes.status === "rejected" ? spikes : anomalies.status === "rejected" ? anomalies : null;
        if (failed) throw new PartialAlertScan(found, diagnosis, failed.reason);
        return { alerts: found, diagnosis };
      }
    );
  } catch (err) {
    failure = err;
    scanned = partialScanOf(err);
    console.warn(`[alerts/current] scan for ${clientId} failed`, (err as Error)?.message ?? err);
  }
  const down = await siteDown;
  // Nothing to show is "not checked", never "all clear" - even if a
  // diagnosis survived (the bell and the status pill read the alerts).
  if (failure !== null && scanned.alerts.length === 0 && down.length === 0) throw failure;
  // While the site is down, "Analytics sees nobody" and "the shop stopped
  // sending sales" are that outage, not two more urgent things to check.
  const rest = down.length > 0 ? scanned.alerts.filter((a) => !isSiteDownSymptom(a.id)) : scanned.alerts;
  return { alerts: [...down, ...rest], diagnosis: scanned.diagnosis };
});

/**
 * What the header bell counts: alerts that need a look (Pilne + Ważne) -
 * the same number as the overview's status pill and Dziś's "N spraw"
 * (lib/alerts/overview-story).
 */
export function countAttentionAlerts(alerts: Anomaly[]): number {
  return attentionAlerts(alerts).length;
}

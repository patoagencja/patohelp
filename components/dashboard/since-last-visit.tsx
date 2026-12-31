import { Suspense } from "react";

import { getRecordsForRequest } from "@/components/dashboard/records-section";
import {
  SinceLastVisitStrip,
  VisitRecorder,
} from "@/components/dashboard/since-last-visit-strip";
import type { Anomaly } from "@/lib/alerts/anomalies";
import { attentionAlerts } from "@/lib/alerts/overview-story";
import type { Viewer } from "@/lib/dashboard/context";
import { loadRecapDays } from "@/lib/visits/load";
import {
  alertSnapshot,
  buildRecap,
  clientVisitKey,
  parseVisitLog,
  recapWindow,
  visitedEntry,
  warsawDate,
} from "@/lib/visits/recap";

interface Props {
  clientId: string;
  clientSlug: string;
  ecommerce: boolean;
  /** The page's own viewer read (carries the visit log). */
  viewer: Promise<Viewer>;
  /** The page's alert scan (the same one the bell and the hero use). */
  alerts: Promise<Anomaly[]>;
}

/**
 * Records and the alert scan are usually cached; when cold, the strip shows
 * without them rather than popping in late above a page being read.
 */
const WAIT_MS = 2500;

function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

/** What the bell and the status pill count (Pilne + Ważne): the alerts worth a line. */
const needingLook = (list: Anomaly[]) => attentionAlerts(list);

/**
 * "Co nowego od Twojej ostatniej wizyty" for Przegląd: the recap strip after
 * a 2+ day gap, and the invisible part that remembers this visit. Both
 * stream in on their own; neither holds the page. Loads with no recap due
 * read nothing extra (the visit log comes with the viewer), and most of them
 * don't write either.
 */
export function SinceLastVisit(props: Props) {
  return (
    <>
      <Suspense fallback={null}>
        <RecapStrip {...props} />
      </Suspense>
      <Suspense fallback={null}>
        <Recorder {...props} />
      </Suspense>
    </>
  );
}

async function RecapStrip({ clientId, clientSlug, ecommerce, viewer, alerts }: Props) {
  const v = await viewer.catch(() => null);
  if (!v?.userId) return null;
  const nowMs = Date.now();
  const due = recapWindow(parseVisitLog(v.userMetadata)[clientVisitKey(clientId)], nowMs);
  if (!due) return null;

  const [days, records, list] = await Promise.all([
    loadRecapDays(clientId, warsawDate(due.fromMs), warsawDate(nowMs), ecommerce).catch(() => []),
    within(getRecordsForRequest(clientId, ecommerce), WAIT_MS),
    within(alerts, WAIT_MS),
  ]);
  const current = list ? needingLook(list) : null;
  const recap = buildRecap({
    fromMs: due.fromMs,
    nowMs,
    ecommerce,
    days,
    records,
    snapshot: due.snapshot,
    alerts: current ? current.map((a) => ({ id: a.id, title: a.title })) : null,
  });
  if (!recap) return null;
  return (
    <SinceLastVisitStrip
      recap={recap}
      clientSlug={clientSlug}
      alertIds={current ? current.map((a) => a.id) : null}
    />
  );
}

async function Recorder({ clientId, clientSlug, viewer, alerts }: Props) {
  const [v, list] = await Promise.all([viewer.catch(() => null), alerts.catch(() => null)]);
  if (!v?.userId) return null;
  const ids = list ? needingLook(list).map((a) => a.id) : null;
  const entry = parseVisitLog(v.userMetadata)[clientVisitKey(clientId)];
  // A revisit within the hour with the same alerts: no round trip at all.
  if (!visitedEntry(entry, Date.now(), ids ? alertSnapshot(ids) : null)) return null;
  return <VisitRecorder clientSlug={clientSlug} alertIds={ids} />;
}

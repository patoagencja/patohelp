// One story on Przegląd and Dziś instead of the same news three times. The
// overview stacks the alert line, "Dlaczego spadło?" and (above every page)
// the data-source health notice; each is right on its own, but together they
// counted alerts three ways and told one drop twice. This module decides who
// tells what. Pure and import-free (no "@/"): the unit tests run it directly
// under Node's type stripping. It never changes what is detected, e-mailed
// or listed on Alerty - only what the overview shows where.
//
// The model:
// - One number for "how many need a look": every open Pilne + Ważne alert.
//   The header bell, the status pill, the alert line's "Wszystkie N" and
//   Dziś's "N spraw" all show it. The only other alert count is the recap's
//   "nowe od Twojej wizyty", labelled as such (lib/visits/recap.ts).
// - A drop is told once. When "Dlaczego spadło?" is shown, the streak alert
//   about the same key result and days (lib/alerts/streaks.ts: "Od tygodnia
//   sprzedaż jest o 67% niższa...") stays off the overview's alert line and
//   Dziś's list - the diagnosis card says the same and why. It still counts
//   in N (the card stands in for it) and keeps its card on Alerty.
// - An outage is told once. When the diagnosis's top cause is the website,
//   Analytics, cart or shop-feed outage an open alert already names on the
//   line above it, or the data gap the health notice at the top names, the
//   card refers to it ("to ta sama awaria, o której mówi alert wyżej")
//   instead of repeating the evidence.

/** Pilne + Ważne: what the bell counts (FYI-level "medium" stays on Alerty). */
export function needsAttention(severity: string): boolean {
  return severity === "critical" || severity === "high";
}

/** The alerts that need a look, in the order given. */
export function attentionAlerts<T extends { severity: string }>(alerts: readonly T[]): T[] {
  return alerts.filter((a) => needsAttention(a.severity));
}

/** The status pill's input: how many need a look, and whether one is Pilne. */
export function attentionSummary(alerts: readonly { severity: string }[]): { attention: number; urgent: boolean } {
  const open = attentionAlerts(alerts);
  return { attention: open.length, urgent: open.some((a) => a.severity === "critical") };
}

/** What this module reads of an alert (lib/alerts/anomalies Anomaly). */
export interface StoryAlert {
  id: string;
  severity: string;
  /** Multi-day runs: the streak's first and last day. */
  streak?: { start: string; end: string } | null;
}

/** What this module reads of "Dlaczego spadło?" (lib/diagnose/drop DropDiagnosis). */
export interface StoryDiagnosis {
  /** "sales" | "orders" | "sessions" | "clicks" */
  key: string;
  /** The window, oldest first; the last one is yesterday. */
  dates: readonly string[];
  likely: {
    id: string;
    /** For id "tracking": "site" | "ga4" | "checkout" | "shop-feed" | "incomplete" | ... */
    tracking?: string;
    /** For tracking "incomplete": the source still filling in. */
    source?: string;
  } | null;
}

/** Data sources the health notice at the top of the page talks about. */
export type NoticedSource = "ads" | "ga4";

/** The integration providers behind each source (lib/dashboard/integration-health ProviderKey). */
export function noticedSourceOf(provider: string): NoticedSource | null {
  if (provider === "ga4") return "ga4";
  return /_ads$/.test(provider) ? "ads" : null;
}

/** Where the diagnosis's top cause is already told above the card. */
export type SeenAbove = "alert" | "notice";

const STREAK_ID = /^streak-([a-z]+)-(\d{4}-\d{2}-\d{2})$/;

/** "sales" from "streak-sales-2026-12-24" (null: not a streak alert). */
export function streakMetricOf(alertId: string): string | null {
  return STREAK_ID.exec(alertId)?.[1] ?? null;
}

/**
 * The streak metrics that tell the same fall as the diagnosis's key. A
 * shop's sales and orders are one key result (the diagnosis itself falls
 * back from one to the other, and the streak card names both); ad clicks
 * and site visits are two different stories.
 */
const SAME_DROP: Record<string, readonly string[]> = {
  sales: ["sales", "orders"],
  orders: ["orders", "sales"],
  sessions: ["sessions"],
  clicks: ["clicks"],
};

/**
 * Whether an alert is the streak about the drop "Dlaczego spadło?" explains:
 * the same key result, on days that overlap the diagnosis's window. (Both
 * come from one scan and end yesterday, so they overlap whenever both exist;
 * the check keeps a stale pair apart.)
 */
export function tellsSameDrop(alert: StoryAlert, d: StoryDiagnosis | null): boolean {
  if (!d || d.dates.length === 0) return false;
  const m = STREAK_ID.exec(alert.id);
  if (!m) return false;
  if (!(SAME_DROP[d.key] ?? [d.key]).includes(m[1])) return false;
  const first = d.dates[0];
  const last = d.dates[d.dates.length - 1];
  // Without its days, a streak runs from the day in its id to yesterday.
  const start = alert.streak?.start ?? m[2];
  const end = alert.streak?.end ?? last;
  return start <= last && end >= first;
}

/** The outage an alert is about, in the diagnosis's words (lib/diagnose/drop OutageKind). */
export function outageKindOf(alertId: string): "site" | "ga4" | "checkout" | "shop-feed" | null {
  // lib/alerts/site-guard siteNoticeKey("down", ...); lib/alerts/data-flow incidentId.
  if (alertId.startsWith("site-down-")) return "site";
  const m = /^flow-(ga4|checkout|shop-feed)-/.exec(alertId);
  return m ? (m[1] as "ga4" | "checkout" | "shop-feed") : null;
}

/**
 * The open alert about the outage the diagnosis names as its top cause.
 * Matched by kind: there is one website status per client, and a data-flow
 * incident that ended and came back later is still the same broken tag,
 * cart or feed to the reader.
 */
export function outageAlertFor<T extends StoryAlert>(alerts: readonly T[], d: StoryDiagnosis | null): T | null {
  const c = d?.likely;
  if (!c || c.id !== "tracking" || !c.tracking) return null;
  return alerts.find((a) => outageKindOf(a.id) === c.tracking) ?? null;
}

/** Whether the health notice already says the diagnosis's top cause: the key's source isn't syncing. */
export function noticeTellsCause(d: StoryDiagnosis | null, noticed: readonly NoticedSource[]): boolean {
  const c = d?.likely;
  if (!c || c.id !== "tracking" || c.tracking !== "incomplete") return false;
  return (c.source === "ads" || c.source === "ga4") && noticed.includes(c.source);
}

export interface OverviewPlan<T> {
  /** Every open Pilne + Ważne alert: the bell, the pill, "Wszystkie N". */
  total: number;
  /** One of them is Pilne. */
  urgent: boolean;
  /** The alert line's one alert; null = no line. */
  lead: T | null;
  /** The diagnosis card refers to this instead of repeating it. */
  seenAbove: SeenAbove | null;
}

/**
 * Przegląd: the status pill's count, the alert line's alert and what the
 * "Dlaczego spadło?" card can refer to. Without a diagnosis the line leads
 * with the first Pilne alert, else the first one (as it always has).
 */
export function planOverview<T extends StoryAlert>(input: {
  alerts: readonly T[];
  diagnosis: StoryDiagnosis | null;
  /** Sources the health notice names (empty when there is none). */
  noticed?: readonly NoticedSource[];
}): OverviewPlan<T> {
  const open = attentionAlerts(input.alerts);
  const d = input.diagnosis;
  const line = open.filter((a) => !tellsSameDrop(a, d));
  const outage = outageAlertFor(line, d);
  const top = line.some((a) => a.severity === "critical") ? "critical" : "high";
  // The outage behind the drop leads the line when nothing more urgent
  // does, so the card's "wyżej" points at it.
  const lead = outage && outage.severity === top ? outage : line.find((a) => a.severity === "critical") ?? line[0] ?? null;
  const seenAbove: SeenAbove | null = noticeTellsCause(d, input.noticed ?? [])
    ? "notice"
    : outage !== null && lead === outage
      ? "alert"
      : null;
  return { total: open.length, urgent: open.some((a) => a.severity === "critical"), lead, seenAbove };
}

export interface TodayPlan<T> {
  /** "Na co uważać" in order; null is the "Dlaczego spadło?" row. */
  rows: Array<T | null>;
  /** Open alerts left for "Wszystkie alerty". */
  hidden: number;
  /** Every open Pilne + Ważne alert (the same N as Przegląd's pill). */
  total: number;
  /** The diagnosis row refers to this instead of repeating it. */
  seenAbove: SeenAbove | null;
}

/**
 * Dziś's "Na co uważać": Pilne first, then Ważne, at most `max` alerts;
 * with a diagnosis, its row right after the Pilne ones (an outage still
 * comes first) and after the outage alert it names, the streak it explains
 * left out.
 */
export function planToday<T extends StoryAlert>(input: {
  alerts: readonly T[];
  diagnosis: StoryDiagnosis | null;
  noticed?: readonly NoticedSource[];
  max?: number;
}): TodayPlan<T> {
  const max = input.max ?? 3;
  const open = attentionAlerts(input.alerts);
  const ordered = [...open.filter((a) => a.severity === "critical"), ...open.filter((a) => a.severity !== "critical")];
  const d = input.diagnosis;
  if (!d) {
    const shown = ordered.slice(0, max);
    return { rows: shown, hidden: ordered.length - shown.length, total: open.length, seenAbove: null };
  }
  const list = ordered.filter((a) => !tellsSameDrop(a, d));
  const shown = list.slice(0, max);
  const outage = outageAlertFor(shown, d);
  const before = shown.filter((a) => a.severity === "critical" || a === outage);
  const after = shown.filter((a) => !before.includes(a));
  const seenAbove: SeenAbove | null = noticeTellsCause(d, input.noticed ?? []) ? "notice" : outage ? "alert" : null;
  return { rows: [...before, null, ...after], hidden: list.length - shown.length, total: open.length, seenAbove };
}

// Calendar reminders (Kalendarz, step 3): a short nudge at T-42, T-28,
// T-14, T-7 and T-2 days before an occasion - "Dzień Matki za 4 tygodnie:
// zamów kreacje i zaplanuj ofertę" - in "Co dziś robimy" on Dziś (with
// "Zrobione / Pomiń") and in the Monday e-mail. Pure and import-free (type
// imports aside): the unit tests run it under Node's type stripping. Dates
// are Warsaw calendar days ("yyyy-MM-dd"), counted to the occasion's first
// day like the phases in ./events.
//
// A reminder shows from its milestone until the day before the next one
// (the last, T-2, until the eve of the occasion), so a client who opens
// Dziś two days late still gets it, and there is never more than one per
// occasion. Its id names the occasion, the year and the milestone - never
// the day's countdown - so a "Zrobione" keeps it hidden and the next
// milestone asks again.

import type { Branch, Occurrence, Phase, PhaseKey } from "./events";

/** Days before the occasion's first day a reminder starts. */
export const MILESTONES = [42, 28, 14, 7, 2] as const;
export type Milestone = (typeof MILESTONES)[number];

/**
 * Occasions that only mean something to an online shop: a free-delivery
 * day and Amazon's price war. Never reminded to engagement clients.
 */
export const SHOP_ONLY_OCCASIONS: readonly string[] = ["dzien-darmowej-dostawy", "prime-day"];

export interface ReminderScope {
  /** An e-commerce client (shop words, delivery dates). */
  shop: boolean;
  /** The client's branches; none = not known yet. */
  branches: readonly Branch[];
}

export interface ReminderWindow {
  milestone: Milestone;
  /** First and last day the reminder shows (inclusive). */
  from: string;
  to: string;
}

export interface Reminder extends ReminderWindow {
  /** Stable per occasion, year and milestone: "dzien-matki:2027:28". */
  id: string;
  occasionId: string;
  /** The occasion's year (its main day's). */
  year: number;
  occasion: Occurrence;
  /** Days from today to the occasion's first day. */
  daysToStart: number;
  /** The phase the occasion is in on that day, and the one after it. */
  phase: Phase;
  next: Phase | null;
  /** "za 4 tygodnie", "za 25 dni", "jutro". */
  until: string;
  /** "zamów kreacje i zaplanuj ofertę" (lower case, no full stop). */
  action: string;
  /** "Dzień Matki za 4 tygodnie: zamów kreacje i zaplanuj ofertę" */
  title: string;
  /** "Przygotowanie do 11 maja, potem rozgrzewka." */
  detail: string;
}

// ---------------------------------------------------------------- dates

const MS_DAY = 86_400_000;

function toUtc(iso: string): number {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
}

function addDays(iso: string, days: number): string {
  return new Date(toUtc(iso) + days * MS_DAY).toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / MS_DAY);
}

const MONTHS_GEN = [
  "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca",
  "lipca", "sierpnia", "września", "października", "listopada", "grudnia",
];

/** "14 lutego" (as ./events dayLabel). */
function dayLabel(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS_GEN[Number(iso.slice(5, 7)) - 1]}`;
}

function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}

// ---------------------------------------------------------------- which

/**
 * Whether the client gets reminders about this occasion. With branches
 * picked: the same match as the Kalendarz filter. Branches not known yet:
 * a shop gets every occasion the Kalendarz shows by default, an engagement
 * client only the ones for everyone (Wielkanoc, Black Friday, Święta) - a
 * door maker has nothing to plan for Walentynki, and the Monday e-mail
 * would say so to their whole team.
 */
export function remindsAbout(occ: Pick<Occurrence, "id" | "branches">, scope: ReminderScope): boolean {
  if (!scope.shop && SHOP_ONLY_OCCASIONS.includes(occ.id)) return false;
  if (occ.branches.includes("wszystkie")) return true;
  if (scope.branches.length > 0) return occ.branches.some((b) => scope.branches.includes(b));
  return scope.shop;
}

/**
 * The milestones that apply: none earlier than the occasion's first phase
 * (a small occasion starts its preparation at T-21, so it gets T-14, T-7
 * and T-2; a big one all five).
 */
export function milestonesFor(occ: Pick<Occurrence, "start" | "phases">): Milestone[] {
  const first = occ.phases[0];
  const lead = first ? daysBetween(first.start, occ.start) : 0;
  return MILESTONES.filter((m) => m <= lead);
}

/** Each milestone's days: from it to the day before the next one; the last until the eve of the occasion. */
export function reminderWindows(occ: Pick<Occurrence, "start" | "phases">): ReminderWindow[] {
  const ms = milestonesFor(occ);
  return ms.map((m, i) => ({
    milestone: m,
    from: addDays(occ.start, -m),
    to: addDays(occ.start, -(ms[i + 1] ?? 0) - 1),
  }));
}

/** "dzien-matki:2027:28" - also what the "Zrobione / Pomiń" key is built from. */
export function reminderId(occ: Pick<Occurrence, "id" | "day">, milestone: Milestone): string {
  return `${occ.id}:${occ.day.slice(0, 4)}:${milestone}`;
}

// ---------------------------------------------------------------- words

const ACTION: Record<PhaseKey, { shop: string; lead: string }> = {
  przygotowanie: { shop: "zamów kreacje i zaplanuj ofertę", lead: "zamów kreacje i ustal przekaz" },
  rozgrzewka: {
    shop: "czas na rozgrzewkę - zasięg, wideo i grupy remarketingowe",
    lead: "czas na rozgrzewkę - zasięg, wideo i grupy remarketingowe",
  },
  start: {
    shop: "uruchom kampanie sprzedażowe, budżet podnoś stopniowo",
    lead: "uruchom kampanie, budżet podnoś stopniowo",
  },
  szczyt: {
    shop: "bez dużych zmian w kampaniach, pilnuj budżetu",
    lead: "bez dużych zmian w kampaniach, pilnuj budżetu",
  },
};

/** "jutro", "za tydzień", "za 4 tygodnie", "za 25 dni". */
export function untilLabel(days: number): string {
  if (days <= 0) return "dziś";
  if (days === 1) return "jutro";
  if (days % 7 === 0) {
    const w = days / 7;
    return w === 1 ? "za tydzień" : `za ${w} ${plural(w, "tydzień", "tygodnie", "tygodni")}`;
  }
  return `za ${days} dni`;
}

/** The phase on `day`; before the first one (never, for a reminder) the first. */
function phaseOn(occ: Occurrence, day: string): { phase: Phase; next: Phase | null } {
  const i = occ.phases.findIndex((p) => day >= p.start && day <= p.end);
  const idx = i >= 0 ? i : day > occ.end ? occ.phases.length - 1 : 0;
  return { phase: occ.phases[idx], next: occ.phases[idx + 1] ?? null };
}

/**
 * One short line under the title (two lines on a phone, then it's cut):
 * the last delivery day first when it matters - from the sales start on it
 * is what customers ask about - then where the phases stand.
 */
function detailFor(occ: Occurrence, phase: Phase, next: Phase | null, day: string, shop: boolean): string {
  const parts: string[] = [];
  if (shop && occ.deliveryCutoff && occ.deliveryCutoff >= day && (phase.key === "start" || phase.key === "szczyt")) {
    parts.push(`Ostatni dzień dostawy: ok. ${dayLabel(occ.deliveryCutoff)}.`);
  }
  parts.push(
    next
      ? `${phase.label} do ${dayLabel(phase.end)}, potem ${next.label.toLowerCase()}.`
      : `Szczyt trwa do ${dayLabel(occ.end)}.`
  );
  if (occ.approximate) parts.push("Termin do potwierdzenia.");
  return parts.join(" ");
}

/**
 * The reminder for one window. `day`: the day whose phase it speaks of
 * (Dziś: today; the e-mail: the day it starts showing, when that is later
 * in the week); `today`: the day the countdown runs from.
 */
export function buildReminder(
  occ: Occurrence,
  w: ReminderWindow,
  opts: { day: string; today: string; shop: boolean }
): Reminder {
  const { day, today, shop } = opts;
  const { phase, next } = phaseOn(occ, day);
  const daysToStart = daysBetween(today, occ.start);
  const until = untilLabel(daysToStart);
  const action = ACTION[phase.key][shop ? "shop" : "lead"];
  return {
    ...w,
    id: reminderId(occ, w.milestone),
    occasionId: occ.id,
    year: Number(occ.day.slice(0, 4)),
    occasion: occ,
    daysToStart,
    phase,
    next,
    until,
    action,
    title: `${occ.name} ${until}: ${action}`,
    detail: detailFor(occ, phase, next, day, shop),
  };
}

// ---------------------------------------------------------------- lists

const byStart = (a: Reminder, b: Reminder) =>
  a.occasion.start === b.occasion.start
    ? a.occasion.day.localeCompare(b.occasion.day)
    : a.occasion.start.localeCompare(b.occasion.start);

/**
 * Today's reminders (Dziś): at most one per occasion, soonest occasion
 * first. `occasions` is ./events upcoming() (any horizon past 42 days).
 */
export function activeReminders(occasions: readonly Occurrence[], today: string, scope: ReminderScope): Reminder[] {
  const out: Reminder[] = [];
  for (const occ of occasions) {
    if (!remindsAbout(occ, scope)) continue;
    const w = reminderWindows(occ).find((r) => today >= r.from && today <= r.to);
    if (w) out.push(buildReminder(occ, w, { day: today, today, shop: scope.shop }));
  }
  return out.sort(byStart);
}

/**
 * The reminders showing at any point in the `days` from `today` on (the
 * Monday e-mail's week), one per occasion: the one showing today, else the
 * first to start in that time - in the words of its first day, counted
 * from today. Soonest occasion first; the caller drops the marked ones and
 * keeps the first one or two.
 */
export function upcomingReminders(
  occasions: readonly Occurrence[],
  today: string,
  scope: ReminderScope,
  days = 7
): Reminder[] {
  const last = addDays(today, days - 1);
  const out: Reminder[] = [];
  for (const occ of occasions) {
    if (!remindsAbout(occ, scope)) continue;
    // Windows run in date order, so the first that overlaps is the earliest.
    const w = reminderWindows(occ).find((r) => r.to >= today && r.from <= last);
    if (w) out.push(buildReminder(occ, w, { day: w.from > today ? w.from : today, today, shop: scope.shop }));
  }
  return out.sort(byStart);
}

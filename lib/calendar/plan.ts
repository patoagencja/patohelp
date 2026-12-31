// "Plan promocji krok po kroku" (Kalendarz, step 5): a ready checklist for
// one occasion, each step dated from the occasion's phases (./events).
// Pure data plus functions, import-free (type imports aside): the unit
// tests run it under Node's type stripping. Dates are Warsaw calendar days.
//
// Shops get the full plan. Engagement and lead clients get a shorter one
// without the shop-only steps (Merchant Center, the last delivery day,
// seasonality adjustments for a sale) and in their own words - no
// discounts or sales talk where nothing is sold online.

import type { Occurrence, Phase, PhaseKey } from "./events";

export type PlanStepId =
  | "oferta"
  | "kreacje"
  | "merchant-center"
  | "remarketing"
  | "budzet"
  | "korekta-sezonowa"
  | "mail"
  | "dostawa"
  | "po-wydarzeniu";

export interface PlanStepCopy {
  title: string;
  /** One or two plain sentences: what to do and why. */
  detail: string;
}

export interface PlanStepDef {
  id: PlanStepId;
  shop: PlanStepCopy;
  /** Engagement and lead clients; absent = a shop-only step. */
  lead?: PlanStepCopy;
}

/** The steps, in the order they read when two fall due on the same day. */
export const PLAN_STEPS: readonly PlanStepDef[] = [
  {
    id: "oferta",
    shop: {
      title: "Oferta i rabat",
      detail: "Ustal, co i za ile: rabat, zestaw albo gratis. Sprawdź stany magazynowe i marżę, zanim zamówisz kreacje.",
    },
    lead: {
      title: "Przekaz i oferta",
      detail: "Ustal główny przekaz na tę okazję i ewentualną ofertę, np. rabat albo dodatkową usługę, zanim zamówisz kreacje.",
    },
  },
  {
    id: "kreacje",
    shop: {
      title: "Kreacje: grafiki i wideo",
      detail: "Grafiki i krótkie wideo w kwadracie i w pionie (1:1, 9:16), z datą i ofertą. Gotowe przed rozgrzewką.",
    },
    lead: {
      title: "Kreacje: grafiki i wideo",
      detail: "Grafiki i krótkie wideo w kwadracie i w pionie (1:1, 9:16), z przekazem na okazję. Gotowe przed rozgrzewką.",
    },
  },
  {
    id: "merchant-center",
    shop: {
      title: "Promocja w Merchant Center",
      detail: "Zgłoś promocję kilka dni przed jej startem. Google sprawdza każdą promocję, zanim pokaże ją przy produktach.",
    },
  },
  {
    id: "remarketing",
    shop: {
      title: "Grupy remarketingowe i rozgrzewka",
      detail: "Kampanie zasięgowe i wideo budują grupy osób, które obejrzały reklamy albo odwiedziły stronę. To do nich trafi oferta w szczycie.",
    },
    lead: {
      title: "Grupy remarketingowe i rozgrzewka",
      detail: "Kampanie zasięgowe i wideo budują grupy osób, które obejrzały reklamy albo odwiedziły stronę. Do nich wrócimy z przekazem w szczycie.",
    },
  },
  {
    id: "budzet",
    shop: {
      title: "Budżet: podnoś stopniowo",
      detail: "Maks. 20-30% naraz, co 2-3 dni. Większy skok cofa kampanię w Meta do fazy uczenia. W szczycie bez dużych zmian.",
    },
    lead: {
      title: "Budżet: podnoś stopniowo",
      detail: "Maks. 20-30% naraz, co 2-3 dni. Większy skok cofa kampanię w Meta do fazy uczenia. W szczycie bez dużych zmian.",
    },
  },
  {
    id: "korekta-sezonowa",
    shop: {
      title: "Google Ads: korekta sezonowa",
      detail: "Przy promocji na 1-7 dni ustaw korektę sezonową w kampaniach z inteligentnym ustalaniem stawek, żeby stawki od pierwszego dnia liczyły się z większą sprzedażą. Po tych dniach wracają do normy same.",
    },
  },
  {
    id: "mail",
    shop: {
      title: "Mail do bazy",
      detail: "Newsletter na start kampanii, a w szczycie przypomnienie dla tych, którzy jeszcze nie kupili.",
    },
    lead: {
      title: "Mail do bazy",
      detail: "Newsletter albo mail do bazy klientów z przekazem na okazję: na start kampanii i krótkie przypomnienie w szczycie.",
    },
  },
  {
    id: "dostawa",
    shop: {
      title: "Ostatni dzień dostawy na stronie",
      detail: "Pokaż na stronie i w reklamach, do kiedy zamówienie dojdzie na czas. Po tym dniu zmień komunikat, np. na bon podarunkowy albo odbiór osobisty.",
    },
  },
  {
    id: "po-wydarzeniu",
    shop: {
      title: "Po wydarzeniu: remarketing i wyprzedaż",
      detail: "Remarketing do osób, które oglądały, a nie kupiły, i wyprzedaż końcówek. Zanotuj, co zadziałało - przyda się za rok.",
    },
    lead: {
      title: "Po wydarzeniu: remarketing",
      detail: "Remarketing do osób, które odwiedziły stronę, i krótkie podsumowanie: co zadziałało, przyda się za rok.",
    },
  },
];

/** Google checks a promotion before it shows; "a few days" ahead of its start. */
export const MERCHANT_REVIEW_DAYS = 4;
/** Google: seasonality adjustments are meant for events of 1-7 days. */
export const ADJUSTMENT_MAX_DAYS = 7;
/** How long "after the occasion" lasts. */
export const AFTER_DAYS = 7;

export interface PlanStep extends PlanStepCopy {
  id: PlanStepId;
  /** When the step starts making sense (inclusive). */
  from: string;
  /** Its deadline, or a window's last day (inclusive). */
  to: string;
  /** "deadline": done by `to`; "window": worked on from `from` to `to`. */
  kind: "deadline" | "window";
  /** The date is an estimate (the last delivery day depends on the courier). */
  approximate?: boolean;
  /** Seasonality adjustment: the days it covers. */
  covers?: { start: string; end: string };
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

const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string) => (a < b ? a : b);
const length = (start: string, end: string) => daysBetween(start, end) + 1;

/** The occasion and year as one token: "dzien-matki-2027" (anchors, the ?plan= link). */
export function occasionKey(occ: Pick<Occurrence, "id" | "day">): string {
  return `${occ.id}-${occ.day.slice(0, 4)}`;
}

/**
 * The Kalendarz page with this occasion's plan open (?plan=) and scrolled
 * to (#okazja-): where a Dziś reminder and the Monday e-mail lead.
 * `base`: "/<client slug>", or the full panel URL for an e-mail.
 */
export function occasionPlanHref(base: string, occ: Pick<Occurrence, "id" | "day">): string {
  const key = occasionKey(occ);
  return `${base}/kalendarz?plan=${encodeURIComponent(key)}#okazja-${encodeURIComponent(key)}`;
}

function phase(occ: Occurrence, key: PhaseKey): Phase {
  // Every occurrence from ./events has all four; a hand-made one without
  // a phase falls back to the occasion's own days.
  return occ.phases.find((p) => p.key === key) ?? { key, label: key, todo: "", start: occ.start, end: occ.end };
}

/**
 * The days a seasonality adjustment should cover, or null when the rush is
 * longer than Google's 1-7 days. A shop that ships: the last week before
 * the last delivery day (after it the conversion rate falls, it does not
 * rise). Otherwise the peak phase when it fits, else the occasion's own
 * days from its main day (Black Friday to Cyber Monday, not the whole
 * Black Week).
 */
export function adjustmentWindow(occ: Occurrence, shop: boolean): { start: string; end: string } | null {
  const launch = phase(occ, "start");
  const peak = phase(occ, "szczyt");
  if (shop && occ.deliveryCutoff && occ.deliveryCutoff >= launch.start) {
    return { start: later(launch.start, addDays(occ.deliveryCutoff, -(ADJUSTMENT_MAX_DAYS - 1))), end: occ.deliveryCutoff };
  }
  if (length(peak.start, peak.end) <= ADJUSTMENT_MAX_DAYS) return { start: peak.start, end: peak.end };
  if (length(occ.day, occ.end) <= ADJUSTMENT_MAX_DAYS) return { start: occ.day, end: occ.end };
  return null;
}

type Dates = Omit<PlanStep, "id" | "title" | "detail">;

/** Each step's dates, or null when it doesn't apply to this occasion. */
function datesFor(id: PlanStepId, occ: Occurrence, shop: boolean): Dates | null {
  const prep = phase(occ, "przygotowanie");
  const warm = phase(occ, "rozgrzewka");
  const launch = phase(occ, "start");
  const peak = phase(occ, "szczyt");
  switch (id) {
    case "oferta":
      // The offer first: the creatives are made for it.
      return { from: prep.start, to: addDays(prep.start, Math.floor(daysBetween(prep.start, prep.end) / 2)), kind: "deadline" };
    case "kreacje":
      return { from: prep.start, to: prep.end, kind: "deadline" };
    case "merchant-center": {
      const to = addDays(launch.start, -MERCHANT_REVIEW_DAYS);
      return { from: addDays(to, -6), to, kind: "deadline" };
    }
    case "remarketing":
      return { from: warm.start, to: warm.end, kind: "window" };
    case "budzet":
      return { from: launch.start, to: launch.end, kind: "window" };
    case "korekta-sezonowa": {
      const covers = adjustmentWindow(occ, shop);
      if (!covers) return null;
      const to = addDays(covers.start, -1);
      return { from: earlier(launch.start, to), to, kind: "deadline", covers };
    }
    case "mail":
      return { from: launch.start, to: peak.start, kind: "window" };
    case "dostawa":
      if (!occ.deliveryCutoff) return null;
      return { from: earlier(launch.start, occ.deliveryCutoff), to: occ.deliveryCutoff, kind: "deadline", approximate: true };
    case "po-wydarzeniu":
      return { from: addDays(occ.end, 1), to: addDays(occ.end, AFTER_DAYS), kind: "window" };
  }
}

/**
 * The checklist for one occasion: every step that applies, with its dates,
 * in the order they fall due. `shop` false = the engagement / lead variant.
 */
export function promotionPlan(occ: Occurrence, opts: { shop: boolean }): PlanStep[] {
  const out: PlanStep[] = [];
  const order = new Map<PlanStepId, number>();
  PLAN_STEPS.forEach((def, i) => {
    order.set(def.id, i);
    const copy = opts.shop ? def.shop : def.lead;
    if (!copy) return;
    const dates = datesFor(def.id, occ, opts.shop);
    if (dates) out.push({ id: def.id, ...copy, ...dates });
  });
  return out.sort((a, b) => (a.to === b.to ? (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) : a.to.localeCompare(b.to)));
}

export type StepState = "past" | "now" | "next" | "later";

/**
 * Where each step stands on `today`: its last day gone ("past" - we don't
 * know it was done, only that its time is up), running ("now"), the one
 * starting soonest of those still ahead ("next") and the rest ("later").
 */
export function stepStates(steps: readonly Pick<PlanStep, "from" | "to">[], today: string): StepState[] {
  let next = -1;
  steps.forEach((s, i) => {
    if (s.from > today && (next < 0 || s.from < steps[next].from)) next = i;
  });
  return steps.map((s, i) => {
    if (s.to < today) return "past";
    if (s.from <= today) return "now";
    return i === next ? "next" : "later";
  });
}

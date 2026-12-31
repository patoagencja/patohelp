// Polish marketing calendar: holidays and shopping occasions with lead-time
// phases. Pure date arithmetic on ISO calendar dates ("yyyy-MM-dd"), no
// imports, so it can be unit tested directly and never depends on the
// server's timezone (the caller passes today's date in Europe/Warsaw).

export type EventSize = "duze" | "srednie" | "male";

export type Branch =
  | "wszystkie"
  | "prezenty"
  | "moda"
  | "uroda-zdrowie"
  | "dom-budownictwo"
  | "dzieci"
  | "elektronika"
  | "jedzenie";

/** Branches a client can pick (everything but the catch-all). */
export const BRANCHES: ReadonlyArray<{ id: Exclude<Branch, "wszystkie">; label: string }> = [
  { id: "prezenty", label: "Prezenty" },
  { id: "moda", label: "Moda" },
  { id: "uroda-zdrowie", label: "Uroda i zdrowie" },
  { id: "dom-budownictwo", label: "Dom i budownictwo" },
  { id: "dzieci", label: "Dzieci" },
  { id: "elektronika", label: "Elektronika" },
  { id: "jedzenie", label: "Jedzenie" },
];

export type EventDef = {
  id: string;
  name: string;
  size: EventSize;
  branches: Branch[];
  /** One plain Polish sentence. */
  note: string;
  /** The main day in a given year (ISO date). */
  day: (year: number) => string;
  /** Days after the main day the occasion still runs (long weekends, seasons). */
  lastsDays?: number;
  /** Days before the main day the occasion itself starts (Black Week). */
  startsDaysBefore?: number;
  /** Last order day for delivery before the occasion, counted from its start. */
  deliveryCutoffDays?: number;
  /** Set by someone else (Amazon, couriers, ministries): shown as approximate. */
  approximate?: boolean;
  /** A one-off (a client's own event, lib/calendar/custom.ts): only this year, never repeated. */
  onlyInYear?: number;
};

export type PhaseKey = "przygotowanie" | "rozgrzewka" | "start" | "szczyt";

export type Phase = {
  key: PhaseKey;
  label: string;
  /** What to do in this phase, short. */
  todo: string;
  start: string;
  /** Inclusive. */
  end: string;
};

export type Occurrence = {
  id: string;
  name: string;
  size: EventSize;
  branches: Branch[];
  note: string;
  approximate: boolean;
  /** The main day. */
  day: string;
  /** First and last day of the occasion itself (inclusive). */
  start: string;
  end: string;
  phases: Phase[];
  /** Last order day with delivery before the occasion, if it matters. */
  deliveryCutoff: string | null;
};

// ---------------------------------------------------------------- dates

const MS_DAY = 86_400_000;

function toUtc(iso: string): number {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  return fromUtc(toUtc(iso) + days * MS_DAY);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / MS_DAY);
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(iso: string): number {
  return new Date(toUtc(iso)).getUTCDay();
}

/** Easter Sunday (Gregorian, the anonymous "Meeus/Jones/Butcher" form of Gauss's method). */
export function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(year, month, day);
}

/** Black Friday: the day after the fourth Thursday of November. */
export function blackFriday(year: number): string {
  const first = ymd(year, 11, 1);
  const toThursday = (4 - weekday(first) + 7) % 7;
  return addDays(first, toThursday + 21 + 1);
}

/** End of the Polish school year: the first Friday after 20 June. */
export function schoolYearEnd(year: number): string {
  const after = ymd(year, 6, 21);
  return addDays(after, (5 - weekday(after) + 7) % 7);
}

const fixed = (mmdd: string) => (year: number) => `${year}-${mmdd}`;

// ---------------------------------------------------------------- events

/**
 * The fixed list. Branch lists say for whom the occasion is worth a
 * campaign; "wszystkie" shows for every client whatever they picked.
 */
export const EVENTS: EventDef[] = [
  {
    id: "dzien-babci",
    name: "Dzień Babci i Dziadka",
    size: "male",
    branches: ["prezenty"],
    note: "Dwa dni z rzędu (21 i 22 stycznia) - prezenty kupują głównie wnuki i ich rodzice.",
    day: fixed("01-21"),
    lastsDays: 1,
    deliveryCutoffDays: 3,
  },
  {
    id: "ferie-zimowe",
    name: "Ferie zimowe",
    size: "male",
    branches: ["dzieci", "moda"],
    note: "Trzy tury w różnych województwach (w 2027: od 18 stycznia, 1 lutego i 15 lutego) - zimowe wyjazdy, sprzęt i odzież.",
    // Mid-January to the end of February in four waves; the exact waves
    // change every year (ministry decision).
    day: fixed("01-18"),
    lastsDays: 41,
    approximate: true,
  },
  {
    id: "tlusty-czwartek",
    name: "Tłusty czwartek",
    size: "male",
    branches: ["jedzenie"],
    note: "Ostatni czwartek przed Wielkim Postem - pączki i promocje spożywcze.",
    day: (y) => addDays(easter(y), -52),
  },
  {
    id: "walentynki",
    name: "Walentynki",
    size: "srednie",
    branches: ["prezenty", "uroda-zdrowie", "moda"],
    note: "Najwięcej zakupów w ostatnim tygodniu - liczy się szybka dostawa.",
    day: fixed("02-14"),
    deliveryCutoffDays: 3,
  },
  {
    id: "sezon-remontowy-wiosna",
    name: "Wiosenny sezon remontowy",
    size: "srednie",
    branches: ["dom-budownictwo"],
    note: "Od marca do czerwca rośnie liczba zapytań o remonty, okna, drzwi i ogród.",
    day: fixed("03-01"),
    lastsDays: 121,
  },
  {
    id: "dzien-kobiet",
    name: "Dzień Kobiet",
    size: "male",
    branches: ["prezenty", "uroda-zdrowie"],
    note: "Kwiaty, kosmetyki i drobne prezenty - zakupy na ostatnią chwilę.",
    day: fixed("03-08"),
    deliveryCutoffDays: 2,
  },
  {
    id: "wielkanoc",
    name: "Wielkanoc",
    size: "srednie",
    branches: ["wszystkie"],
    note: "Ruchome święto - zakupy spożywcze, dekoracje i prezenty w ostatnich dwóch tygodniach.",
    day: easter,
    lastsDays: 1,
    deliveryCutoffDays: 4,
  },
  {
    id: "majowka",
    name: "Majówka",
    size: "srednie",
    branches: ["dom-budownictwo", "jedzenie"],
    note: "Długi weekend 1-3 maja - ogród, grill, wyjazdy i prace przy domu.",
    day: fixed("05-01"),
    lastsDays: 2,
  },
  {
    id: "dzien-matki",
    name: "Dzień Matki",
    size: "srednie",
    branches: ["prezenty", "uroda-zdrowie"],
    note: "Jedna z największych okazji prezentowych wiosny.",
    day: fixed("05-26"),
    deliveryCutoffDays: 3,
  },
  {
    id: "boze-cialo",
    name: "Boże Ciało (długi weekend)",
    size: "male",
    branches: ["dom-budownictwo", "jedzenie"],
    note: "Czwartek wolny, wiele osób bierze piątek - wyjazdy i prace w ogrodzie.",
    day: (y) => addDays(easter(y), 60),
    lastsDays: 3,
  },
  {
    id: "dzien-dziecka",
    name: "Dzień Dziecka",
    size: "srednie",
    branches: ["dzieci", "prezenty"],
    note: "Zabawki, książki i atrakcje - rodzice kupują z wyprzedzeniem.",
    day: fixed("06-01"),
    deliveryCutoffDays: 3,
  },
  {
    id: "dzien-ojca",
    name: "Dzień Ojca",
    size: "male",
    branches: ["prezenty", "elektronika"],
    note: "Mniejszy niż Dzień Matki, ale dobry na elektronikę i gadżety.",
    day: fixed("06-23"),
    deliveryCutoffDays: 3,
  },
  {
    id: "koniec-roku-szkolnego",
    name: "Koniec roku szkolnego i start wakacji",
    size: "male",
    branches: ["dzieci", "moda"],
    note: "Prezenty na zakończenie roku, wyjazdy i letnia odzież.",
    day: schoolYearEnd,
  },
  {
    id: "prime-day",
    name: "Prime Day (Amazon)",
    size: "srednie",
    branches: ["elektronika", "dom-budownictwo"],
    note: "Termin ogłasza Amazon kilka tygodni wcześniej (zwykle lipiec, w 2026: 23-26 czerwca); konkurencja mocno obniża ceny.",
    day: fixed("07-08"),
    lastsDays: 3,
    approximate: true,
  },
  {
    id: "back-to-school",
    name: "Powrót do szkoły",
    size: "srednie",
    branches: ["dzieci", "elektronika", "moda"],
    note: "Szczyt zakupów szkolnych w drugiej połowie sierpnia.",
    day: fixed("08-15"),
    lastsDays: 16,
  },
  {
    id: "sezon-remontowy-jesien",
    name: "Jesienny sezon remontowy",
    size: "srednie",
    branches: ["dom-budownictwo"],
    note: "Wrzesień-listopad: ostatnie prace przed zimą, wymiana okien i drzwi, ocieplenia.",
    day: fixed("09-01"),
    lastsDays: 90,
  },
  {
    id: "dzien-chlopaka",
    name: "Dzień Chłopaka",
    size: "male",
    branches: ["prezenty"],
    note: "Drobne prezenty - dobra okazja na tańsze produkty i zestawy.",
    day: fixed("09-30"),
    deliveryCutoffDays: 2,
  },
  {
    id: "halloween",
    name: "Halloween",
    size: "male",
    branches: ["dzieci", "jedzenie", "moda"],
    note: "Kostiumy, dekoracje i słodycze - głównie młodsi klienci.",
    day: fixed("10-31"),
  },
  {
    id: "dzien-singla",
    name: "Dzień Singla (11.11)",
    size: "srednie",
    branches: ["elektronika", "moda"],
    note: "Wypada w Święto Niepodległości - promocje 11.11 to rozgrzewka przed Black Friday.",
    day: fixed("11-11"),
  },
  {
    id: "black-friday",
    name: "Black Friday i Cyber Monday",
    size: "duze",
    branches: ["wszystkie"],
    note: "Black Week od poniedziałku do Cyber Monday - najdroższe kliknięcia w roku.",
    day: blackFriday,
    startsDaysBefore: 4,
    lastsDays: 3,
  },
  {
    id: "dzien-darmowej-dostawy",
    name: "Dzień Darmowej Dostawy",
    size: "male",
    branches: ["wszystkie"],
    note: "Akcja sklepów internetowych w grudniu (w latach 2021-2023: 14 grudnia); datę ogłaszają organizatorzy.",
    day: fixed("12-14"),
    approximate: true,
  },
  {
    id: "mikolajki",
    name: "Mikołajki",
    size: "srednie",
    branches: ["prezenty", "dzieci"],
    note: "Pierwsza fala prezentów świątecznych.",
    day: fixed("12-06"),
    deliveryCutoffDays: 3,
  },
  {
    id: "swieta",
    name: "Boże Narodzenie",
    size: "duze",
    branches: ["wszystkie"],
    note: "Ostatni dzień dostawy zależy od kuriera - zwykle 18-20 grudnia.",
    day: fixed("12-24"),
    lastsDays: 2,
    deliveryCutoffDays: 5,
  },
  {
    id: "wyprzedaze",
    name: "Wyprzedaże poświąteczne i styczniowe",
    size: "male",
    branches: ["moda", "elektronika"],
    note: "Od 27 grudnia do końca stycznia - wyprzedaż zapasów i zwroty prezentów.",
    day: fixed("12-27"),
    lastsDays: 35,
  },
];

// ---------------------------------------------------------------- phases

/**
 * Lead times by size (days before the occasion starts): industry practice,
 * shown as a suggestion. A new Meta ad set needs about a week to leave the
 * learning phase, so the campaign starts 7-10 days before the peak.
 */
export const LEAD_TIMES: Record<EventSize, { prep: number; warmup: number; launch: number; peak: number }> = {
  duze: { prep: 42, warmup: 21, launch: 10, peak: 3 },
  srednie: { prep: 28, warmup: 14, launch: 10, peak: 5 },
  male: { prep: 21, warmup: 10, launch: 7, peak: 3 },
};

const PHASE_COPY: Record<PhaseKey, { label: string; todo: string }> = {
  przygotowanie: { label: "Przygotowanie", todo: "oferta, kreacje, strona" },
  rozgrzewka: { label: "Rozgrzewka", todo: "zasięg, wideo, budowa grup remarketingowych" },
  start: { label: "Start kampanii", todo: "kampanie sprzedażowe, budżet w górę o 20-30% naraz" },
  szczyt: { label: "Szczyt", todo: "bez dużych zmian w kampaniach, pilnować budżetu" },
};

export function occurrence(def: EventDef, year: number): Occurrence {
  const day = def.day(year);
  const start = addDays(day, -(def.startsDaysBefore ?? 0));
  const end = addDays(day, def.lastsDays ?? 0);
  const lead = LEAD_TIMES[def.size];
  const bounds: Array<[PhaseKey, string, string]> = [
    ["przygotowanie", addDays(start, -lead.prep), addDays(start, -lead.warmup - 1)],
    ["rozgrzewka", addDays(start, -lead.warmup), addDays(start, -lead.launch - 1)],
    ["start", addDays(start, -lead.launch), addDays(start, -lead.peak - 1)],
    ["szczyt", addDays(start, -lead.peak), end],
  ];
  return {
    id: def.id,
    name: def.name,
    size: def.size,
    branches: def.branches,
    note: def.note,
    approximate: def.approximate ?? false,
    day,
    start,
    end,
    phases: bounds.map(([key, s, e]) => ({ key, ...PHASE_COPY[key], start: s, end: e })),
    deliveryCutoff: def.deliveryCutoffDays ? addDays(start, -def.deliveryCutoffDays) : null,
  };
}

/** Does the event matter for a client in these branches (none picked = all)? */
export function matchesBranches(branches: Branch[], picked: Branch[]): boolean {
  if (picked.length === 0) return true;
  return branches.includes("wszystkie") || branches.some((b) => picked.includes(b));
}

/** Parse "?branze=moda,dzieci" leniently: unknown ids are dropped. */
export function parseBranches(raw: string | string[] | undefined | null): Branch[] {
  const text = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const known = new Set<string>(BRANCHES.map((b) => b.id));
  const out: Branch[] = [];
  for (const part of text.split(",")) {
    const id = part.trim();
    if (known.has(id) && !out.includes(id as Branch)) out.push(id as Branch);
  }
  return out;
}

/**
 * Occasions still ahead or running: the main day within the next
 * `horizonDays`, or the occasion not over yet. Sorted by start.
 */
export function upcoming(today: string, picked: Branch[] = [], horizonDays = 365, events: EventDef[] = EVENTS): Occurrence[] {
  const year = Number(today.slice(0, 4));
  const limit = addDays(today, horizonDays);
  const out: Occurrence[] = [];
  for (const def of events) {
    if (!matchesBranches(def.branches, picked)) continue;
    for (const y of [year - 1, year, year + 1]) {
      if (def.onlyInYear !== undefined && y !== def.onlyInYear) continue;
      const occ = occurrence(def, y);
      if (occ.end < today || occ.start > limit) continue;
      out.push(occ);
    }
  }
  return out.sort((a, b) => (a.start === b.start ? a.day.localeCompare(b.day) : a.start.localeCompare(b.start)));
}

export type Countdown =
  | { state: "trwa"; daysLeft: number }
  | { state: "faza"; phase: Phase; daysToEvent: number; next: Phase | null; daysToNext: number | null }
  | { state: "wkrotce"; daysToEvent: number; next: Phase; daysToNext: number };

/** Where we are against one occasion today. */
export function countdown(occ: Occurrence, today: string): Countdown {
  if (today >= occ.start && today <= occ.end) {
    return { state: "trwa", daysLeft: daysBetween(today, occ.end) };
  }
  const daysToEvent = daysBetween(today, occ.start);
  const idx = occ.phases.findIndex((p) => today >= p.start && today <= p.end);
  if (idx >= 0) {
    const next = occ.phases[idx + 1] ?? null;
    return {
      state: "faza",
      phase: occ.phases[idx],
      daysToEvent,
      next,
      daysToNext: next ? daysBetween(today, next.start) : null,
    };
  }
  const first = occ.phases[0];
  return { state: "wkrotce", daysToEvent, next: first, daysToNext: daysBetween(today, first.start) };
}

// ---------------------------------------------------------------- copy

const MONTHS_GEN = [
  "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca",
  "lipca", "sierpnia", "września", "października", "listopada", "grudnia",
];
export const MONTHS = [
  "Styczeń", "Luty", "Marzec", "Kwiecień", "Maj", "Czerwiec",
  "Lipiec", "Sierpień", "Wrzesień", "Październik", "Listopad", "Grudzień",
];
const WEEKDAYS = ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"];

/** "14 lutego" */
export function dayLabel(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS_GEN[Number(iso.slice(5, 7)) - 1]}`;
}

/** "niedziela" */
export function weekdayLabel(iso: string): string {
  return WEEKDAYS[weekday(iso)];
}

/** "14 lutego", "1-3 maja", "27 grudnia - 31 stycznia" (year only when it differs from `today`'s). */
export function rangeLabel(start: string, end: string, today?: string): string {
  const yearSuffix = (iso: string) => (today && iso.slice(0, 4) !== today.slice(0, 4) ? ` ${iso.slice(0, 4)}` : "");
  if (start === end) return `${dayLabel(start)}${yearSuffix(start)}`;
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return `${Number(start.slice(8, 10))}-${dayLabel(end)}${yearSuffix(end)}`;
  }
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${dayLabel(start)}${sameYear ? "" : yearSuffix(start)} - ${dayLabel(end)}${yearSuffix(end)}`;
}

/** "dziś", "jutro", "za 5 dni" */
export function inDays(n: number): string {
  if (n <= 0) return "dziś";
  if (n === 1) return "jutro";
  return `za ${n} dni`;
}

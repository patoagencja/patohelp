// "Dlaczego spadło?": when a client's key result drops, check the usual
// causes on data we already store and say "Najpewniej: ..." with the
// evidence. Deterministic rules, no AI. Pure and import-free (no "@/", no
// date library): the unit tests run this file directly under Node's type
// stripping. The reads live in lib/diagnose/load.ts, which the alert scan
// (lib/alerts/anomalies.ts) calls with the rows it already holds.
//
// The method, plainly:
// - The key result: a shop's sales, then its orders; everyone else's site
//   visits, then ad clicks. A shop without enough sales data to judge is read
//   like everyone else (visits, clicks) - and never in sales words.
// - "Usual" is the streak alerts' baseline (lib/alerts/streaks.ts, same
//   constants - a test keeps them equal): the same weekday over the previous
//   4 weeks, the middle two of the four averaged, at least 3 weeks with data.
//   A drop is the last 3 full days together, or yesterday alone, at least
//   30% under it and beyond the ordinary Poisson wobble of the volume. The
//   3-day window also needs every one of its days down by 20% or more: a
//   slump that already recovered has nothing left to explain, and a single
//   bad day reads better as "wczoraj" than diluted over three.
// - The key splits into a chain of factors that multiply back into it:
//   clicks = spend / CPM x CTR, visits = clicks x visits per click, orders =
//   visits x conversion rate, sales = orders x average order. On a log scale
//   the factors' changes add up to the key's change exactly, so each one's
//   share of the drop is how much of it that factor explains. A factor is a
//   cause only when it moved by 15% or more itself.
// - Causes the chain can't see on its own: an outage of the site, the GA4
//   tag, the cart or the shop's sales feed (the site guard and the data-flow
//   guards) overlapping the window - weighted by the hours people actually
//   visit -, data that hasn't finished arriving, and frequency (Meta) rising
//   behind a lower CTR (fatigue).
// - Ranked by score (0-1, the share explained times how sure the rule is).
//   The top one at 0.4 or more is "Najpewniej", the next ones at 0.2 or more
//   "Możliwe też" (at most 2). Equal scores fall back to a fixed order: the
//   most urgent to check first. Nothing strong enough: we say so and list
//   what was ruled out.

// ---- thresholds -------------------------------------------------------------

/** Same as STREAK_TOLERANCE: how far under the usual value a drop must be. */
export const DROP_TOLERANCE = 0.3;
/** Same as streaks' NOISE_Z: the miss must exceed this many Poisson SDs. */
export const NOISE_Z = 2;
/** Same weekday this many weeks back makes the usual value (streaks). */
export const BASELINE_WEEKS = 4;
/** ... with at least this many of them holding data (streaks). */
export const MIN_BASELINE_WEEKS = 3;
/** The longer window: the last 3 full days together. */
export const WINDOW_DAYS = 3;
/** The 3-day window counts only when each of its days is this far down (streaks' HINT_TOLERANCE). */
export const STILL_DOWN = 0.2;
/** Days of history the diagnosis needs before today. */
export const DIAGNOSE_READ_DAYS = WINDOW_DAYS + 7 * BASELINE_WEEKS;

// Minimum usual volume per day - the streaks' values.
export const MIN_DAILY_SPEND = 5_000;
export const MIN_DAILY_CLICKS = 30;
export const MIN_DAILY_IMPRESSIONS = 1_000;
export const MIN_DAILY_VISITS = 30;
export const MIN_DAILY_ORDERS = 5;
export const MIN_DAILY_SALES = 50_000;
/** Meta impressions that carry reach, for a frequency worth reading. */
export const MIN_DAILY_FREQ_IMPRESSIONS = 1_000;

/** A factor counts as a cause only when it moved at least this much itself. */
export const CAUSE_MIN_CHANGE = 0.15;
/** "Najpewniej" needs this score. */
export const LIKELY_MIN = 0.4;
/** "Możliwe też" needs this score. */
export const ALSO_MIN = 0.2;
export const MAX_ALSO = 2;
/** Frequency up this much behind a lower CTR reads as fatigue. */
export const FATIGUE_MIN_RISE = 0.15;
/**
 * Visits per ad click at most this share of the usual: more traffic vanished
 * than everything outside the ads could account for - the tag or the site.
 */
export const VISITS_COLLAPSE = 0.3;
/** Orders per visit at most this share of the usual while traffic held: the cart or the purchase tag. */
export const CR_COLLAPSE = 0.25;
/** "Traffic held" for the conversion story: visits within this of the usual. */
export const STEADY = 0.15;
/** The key's own numbers still arriving: nearly certain, and it says nothing else is wrong. */
export const INCOMPLETE_SCORE = 0.9;
/** A campaign that spent at most this share of its usual "didn't spend". */
export const STOPPED_SHARE = 0.05;
/** Campaigns named in the evidence carry at least this share of the usual spend. */
export const CAMPAIGN_MIN_SHARE = 0.1;
/** Hours 7:00-22:59 carry most visits: an outage hour then weighs this much ... */
export const DAY_HOUR_WEIGHT = 1.4;
/** ... and a night hour this much (16 x 1.4 + 8 x 0.3 = 24.8, about a plain day). */
export const NIGHT_HOUR_WEIGHT = 0.3;

// ---- types ------------------------------------------------------------------

export type DropKey = "sales" | "orders" | "sessions" | "clicks";
export type CauseId = "tracking" | "spend" | "cpm" | "ctr" | "fatigue" | "mix" | "cr" | "aov";
/** Which evidence the "tracking or site" cause rests on. */
export type TrackingKind = "site" | "ga4" | "checkout" | "shop-feed" | "incomplete" | "visits" | "orders";
export type OutageKind = "site" | "ga4" | "checkout" | "shop-feed";

/** Account totals of one day. A missing field = no data for it that day (never zero). */
export interface DiagDay {
  /** Ad spend, grosze (every campaign). */
  spend?: number | null;
  impressions?: number | null;
  clicks?: number | null;
  /** GA4 sessions, whole site. */
  sessions?: number | null;
  /** The shop's orders (its own feed, else GA4). */
  orders?: number | null;
  /** The shop's sales, grosze. */
  sales?: number | null;
  /** Impressions of the Meta rows that report reach, and that reach: frequency = one / the other. */
  freqImpressions?: number | null;
  reach?: number | null;
}

/** One campaign's spend per date (grosze); a date the account has data for but the campaign doesn't = 0. */
export interface CampaignSeries {
  name: string;
  spend: Readonly<Record<string, number>>;
}

/** A stretch when the site, the GA4 tag, the cart or the shop feed was down (epoch ms). */
export interface Outage {
  kind: OutageKind;
  start: number;
  /** Last seen bad, or now for one still going on. */
  end: number;
  ongoing?: boolean;
}

export interface DiagnoseInput {
  /** Today in Warsaw, "yyyy-MM-dd". Excluded: it is a partial day. */
  today: string;
  /** client_type 'ecommerce'. Everyone else never reads a sales word. */
  shop: boolean;
  days: Readonly<Record<string, DiagDay>>;
  campaigns?: Readonly<Record<string, CampaignSeries>>;
  outages?: readonly Outage[];
  /** Warsaw's UTC offset (minutes), to place outages on calendar days. */
  utcOffsetMin?: number;
  /** Share of GA4 sessions from paid ads (the 30-day source snapshot); null = unknown. */
  paidShare?: number | null;
  /** Where a shop's orders and sales come from. */
  salesSource?: "shop" | "ga4" | null;
  /** Sources with no successful sync since midnight: yesterday is still filling in. */
  incomplete?: { ads?: boolean; ga4?: boolean; shop?: boolean };
  /** Which guards were watching, so "it worked" is only said when we know. */
  watched?: { site?: boolean; flow?: boolean };
}

export interface DropFinding {
  key: DropKey;
  window: "yesterday" | "3days";
  /** Oldest first; the last one is yesterday. */
  dates: string[];
  actual: number;
  usual: number;
  /** Signed, e.g. -0.38. */
  change: number;
}

export interface DropCause {
  id: CauseId;
  /** 0-1: the share of the drop it explains, times how sure the rule is. */
  score: number;
  /** "Reklamy wydały mniej" */
  title: string;
  /** For the "Możliwe też" line: "droższe wyświetlenia (+18%)". */
  short: string;
  /** One line of evidence in plain Polish. */
  evidence: string;
  /** What we check next. */
  action: string;
  /** Only for id "tracking". */
  tracking?: TrackingKind;
  /**
   * Only for tracking "incomplete": the source still filling in, so the
   * overview can tell it is the gap the health notice already names.
   */
  source?: "ads" | "ga4" | "shop";
}

export interface DropDiagnosis extends DropFinding {
  /** "wczoraj" / "ostatnie 3 dni" */
  windowLabel: string;
  /** "Wczoraj wizyt na stronie było o 38% mniej niż zwykle w środy" */
  headline: string;
  /** "312 wizyt, a zwykle w środy ok. 505" */
  numbers: string;
  likely: DropCause | null;
  also: DropCause[];
  /** No single cause: the honest sentence ("Nie widać jednej przyczyny - ..."). */
  unclear: string | null;
  /** Checked with data and not the cause: "wydatki na reklamy w normie (−4%)", "strona działała". */
  ruledOut: string[];
  /** Couldn't check: "częstotliwość (brak danych z Meta)". */
  unchecked: string[];
  method: string;
}

// ---- dates ----------------------------------------------------------------

/** "2026-11-07" + n days, UTC arithmetic. */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday. */
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

// ---- baseline ---------------------------------------------------------------

type Field = keyof DiagDay;
type Value = (d: DiagDay) => number | null;

const EMPTY: DiagDay = {};

const num = (v: number | null | undefined): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const field = (f: Field): Value => (d) => num(d[f]);

/** Median of the weeks: the middle two of 4 averaged, the middle of 3 (as streaks.ts). */
function typical(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Usual value of `date`: the same weekday over the previous 4 weeks. */
export function usualOn(days: Readonly<Record<string, DiagDay>>, date: string, value: Value): number | null {
  const weeks: number[] = [];
  for (let w = 1; w <= BASELINE_WEEKS; w++) {
    const v = value(days[addDaysIso(date, -7 * w)] ?? EMPTY);
    if (v !== null) weeks.push(v);
  }
  return weeks.length >= MIN_BASELINE_WEEKS ? typical(weeks) : null;
}

interface Agg {
  actual: number;
  usual: number;
}

/** Sums of actual and usual over `dates`; null if any day lacks either. */
function aggregate(days: Readonly<Record<string, DiagDay>>, dates: readonly string[], value: Value): Agg | null {
  let actual = 0;
  let usual = 0;
  for (const date of dates) {
    const a = value(days[date] ?? EMPTY);
    const u = usualOn(days, date, value);
    if (a === null || u === null) return null;
    actual += a;
    usual += u;
  }
  return { actual, usual };
}

// ---- is there a drop? -------------------------------------------------------

interface KeyDef {
  field: Field;
  /** The count behind the day-to-day noise. */
  noise: Field;
  /** Minimum usual value per day per field. */
  min: Partial<Record<Field, number>>;
}

const KEYS: Record<DropKey, KeyDef> = {
  sales: { field: "sales", noise: "orders", min: { sales: MIN_DAILY_SALES, orders: MIN_DAILY_ORDERS } },
  orders: { field: "orders", noise: "orders", min: { orders: MIN_DAILY_ORDERS } },
  sessions: { field: "sessions", noise: "sessions", min: { sessions: MIN_DAILY_VISITS } },
  clicks: { field: "clicks", noise: "clicks", min: { clicks: MIN_DAILY_CLICKS } },
};

export interface JudgedWindow extends Agg {
  change: number;
  bad: boolean;
}

/**
 * One key over `dates`, or null when it can't be judged (a day without data,
 * too little volume). For one day it is exactly streaks.ts judgeDay.
 */
export function judgeWindow(
  days: Readonly<Record<string, DiagDay>>,
  key: DropKey,
  dates: readonly string[]
): JudgedWindow | null {
  const def = KEYS[key];
  const agg = aggregate(days, dates, field(def.field));
  if (!agg || agg.usual <= 0) return null;
  for (const [f, min] of Object.entries(def.min) as Array<[Field, number]>) {
    const m = aggregate(days, dates, field(f));
    if (!m || m.usual / dates.length < min) return null;
  }
  const events = aggregate(days, dates, field(def.noise));
  if (!events || events.usual <= 0) return null;
  const change = agg.actual / agg.usual - 1;
  const off = -change;
  const bad = off >= DROP_TOLERANCE && off >= NOISE_Z / Math.sqrt(events.usual);
  return { ...agg, change, bad };
}

const SHOP_KEYS: readonly DropKey[] = ["sales", "orders"];
const TRAFFIC_KEYS: readonly DropKey[] = ["sessions", "clicks"];

/**
 * The key result that dropped and over which window, or null. A shop whose
 * sales can't be judged at all is read on traffic, like everyone else.
 */
export function detectDrop(input: Pick<DiagnoseInput, "today" | "shop" | "days">): DropFinding | null {
  const yesterday = addDaysIso(input.today, -1);
  const last3 = Array.from({ length: WINDOW_DAYS }, (_, i) => addDaysIso(yesterday, i - (WINDOW_DAYS - 1)));
  const judged = (key: DropKey) => judgeWindow(input.days, key, [yesterday]);
  const keys =
    input.shop && SHOP_KEYS.some((k) => judged(k) !== null) ? SHOP_KEYS : TRAFFIC_KEYS;
  for (const key of keys) {
    const y = judged(key);
    const w = judgeWindow(input.days, key, last3);
    // Sustained: every day of the window down by STILL_DOWN - so a slump
    // that recovered yesterday is left alone, and one bad day is told as
    // yesterday rather than diluted over three.
    const sustained = last3.every((d) => {
      const j = judgeWindow(input.days, key, [d]);
      return j !== null && j.change <= -STILL_DOWN;
    });
    if (w?.bad && sustained) {
      return { key, window: "3days", dates: last3, actual: w.actual, usual: w.usual, change: w.change };
    }
    if (y?.bad) return { key, window: "yesterday", dates: [yesterday], actual: y.actual, usual: y.usual, change: y.change };
  }
  return null;
}

// ---- the chain of factors ---------------------------------------------------

type Level = "spend" | "impressions" | "clicks" | "sessions" | "orders" | "sales";
const CHAIN: readonly Level[] = ["spend", "impressions", "clicks", "sessions", "orders", "sales"];
const LEVEL_MIN: Record<Level, number> = {
  spend: MIN_DAILY_SPEND,
  impressions: MIN_DAILY_IMPRESSIONS,
  clicks: MIN_DAILY_CLICKS,
  sessions: MIN_DAILY_VISITS,
  orders: MIN_DAILY_ORDERS,
  sales: MIN_DAILY_SALES,
};
const ADS_LEVELS: ReadonlySet<Level> = new Set<Level>(["spend", "impressions", "clicks"]);

type FactorId = "spend" | "cpm" | "ctr" | "visits" | "cr" | "aov" | "root" | "other";

interface Factor {
  id: FactorId;
  /** actual / usual of the ratio (or of spend itself for the root): 0.7 = -30%. */
  f: number;
  /** Share of the key's drop it explains (signed: < 0 means it helped). */
  share: number;
}

function pairId(from: Level, to: Level): FactorId {
  const k = `${from}>${to}`;
  if (k === "spend>impressions") return "cpm";
  if (k === "impressions>clicks") return "ctr";
  if (k === "clicks>sessions") return "visits";
  if (k === "sessions>orders" || k === "clicks>orders") return "cr";
  if (k === "orders>sales") return "aov";
  return "other";
}

/** ln with a floor, so a fall to zero reads as a very large drop, not -Infinity. */
const ln = (x: number) => Math.log(Math.max(x, 0.01));

// ---- Polish wording ---------------------------------------------------------

const NBSP = "\u00a0";
const MINUS = "\u2212";

/** 1 wizyta, 2-4 wizyty (but 12-14 wizyt), 5+ wizyt. */
export function plPlural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.round(n));
  if (abs === 1) return one;
  const last = abs % 10;
  const lastTwo = abs % 100;
  if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return few;
  return many;
}

function groupNumber(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? MINUS : ""}${String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)}`;
}

/** Whole złote from grosze: "1 240 zł". */
const zl = (grosze: number) => `${groupNumber(grosze / 100)}${NBSP}zł`;

/** Złote with grosze: "18,40 zł". */
function zl2(grosze: number): string {
  const r = Math.round(grosze);
  return `${groupNumber(Math.floor(r / 100))},${String(r % 100).padStart(2, "0")}${NBSP}zł`;
}

/** A rate as a percent with a comma: 0.0124 -> "1,24%". */
const pct2 = (rate: number) => `${(rate * 100).toFixed(2).replace(".", ",")}%`;

/** One decimal with a comma: "1,9". */
const dec1 = (x: number) => x.toFixed(1).replace(".", ",");

/** "2 razy", "1,9 raza" (a fraction takes the genitive, as lib/today/brief). */
function times(x: number): string {
  const v = Math.round(x * 10) / 10;
  return Number.isInteger(v) ? `${v} ${plPlural(v, "raz", "razy", "razy")}` : `${dec1(v)} raza`;
}

/** "+18%", "−42%", "0%". */
export function signedPct(change: number): string {
  const p = Math.round(change * 100);
  return p > 0 ? `+${p}%` : p < 0 ? `${MINUS}${Math.abs(p)}%` : "0%";
}

const absPct = (change: number) => `${Math.abs(Math.round(change * 100))}%`;

/**
 * A factor that was checked and isn't the cause, worded so the number can't
 * read as the level itself ("klikalność 0%"): "klikalność bez zmian",
 * "klikalność w normie (−6%)", "klikalność wyższa niż zwykle (+22%)".
 */
function checked(label: string, change: number, higher: string, lower: string): string {
  if (Math.round(change * 100) === 0) return `${label} bez zmian`;
  if (Math.abs(change) < CAUSE_MIN_CHANGE) return `${label} w normie (${signedPct(change)})`;
  return `${change > 0 ? higher : lower} (${signedPct(change)})`;
}

/** "w środy" - the plural after "w", "we wtorki". */
const ON_WEEKDAYS = ["w niedziele", "w poniedziałki", "we wtorki", "w środy", "w czwartki", "w piątki", "w soboty"];

const SUBJECT: Record<DropKey, (p: number) => string> = {
  sales: (p) => `sprzedaż była o ${p}% niższa`,
  orders: (p) => `zamówień było o ${p}% mniej`,
  sessions: (p) => `wizyt na stronie było o ${p}% mniej`,
  clicks: (p) => `kliknięć w reklamy było o ${p}% mniej`,
};

function countOf(key: DropKey, n: number): string {
  switch (key) {
    case "sales":
      return `${zl(n)} sprzedaży`;
    case "orders":
      return `${groupNumber(n)} ${plPlural(n, "zamówienie", "zamówienia", "zamówień")}`;
    case "sessions":
      return `${groupNumber(n)} ${plPlural(n, "wizyta", "wizyty", "wizyt")}`;
    case "clicks":
      return `${groupNumber(n)} ${plPlural(n, "kliknięcie", "kliknięcia", "kliknięć")}`;
  }
}

const usualFigure = (key: DropKey, n: number) => (key === "sales" ? zl(n) : groupNumber(n));

/** "w środy" (yesterday) / "w te dni" (3 days): where "zwykle" points. */
function usualWhen(f: DropFinding): string {
  return f.window === "yesterday" ? ON_WEEKDAYS[weekday(f.dates[0])] : "w te dni";
}

function headlineOf(f: DropFinding): string {
  const subject = SUBJECT[f.key](Math.round(Math.abs(f.change) * 100));
  return f.window === "yesterday"
    ? `Wczoraj ${subject} niż zwykle ${ON_WEEKDAYS[weekday(f.dates[0])]}`
    : `W ostatnich ${f.dates.length} dniach ${subject} niż zwykle w te dni tygodnia`;
}

function numbersOf(f: DropFinding): string {
  return `${countOf(f.key, f.actual)}, a zwykle ${usualWhen(f)} ok. ${usualFigure(f.key, f.usual)}`;
}

/** "3 godz. 20 min", "40 min". */
function durationText(ms: number): string {
  const min = Math.max(5, Math.round(ms / 60_000 / 5) * 5);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} godz. ${m} min` : `${h} godz.`;
}

/** Local "dd.MM" and "HH:mm" of an instant. */
function localParts(at: number, offsetMin: number): { day: string; clock: string } {
  const d = new Date(at + offsetMin * 60_000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return { day: `${dd}.${mm}`, clock: `${hh}:${mi}` };
}

/** "Przez 3 godz. 20 min (30.12, 13:20–16:40)" / "Od 30.12, 13:20". */
function outageWhen(o: Outage, offsetMin: number): string {
  const a = localParts(o.start, offsetMin);
  if (o.ongoing) return `Od ${a.day}, ${a.clock}`;
  const b = localParts(o.end, offsetMin);
  const span = a.day === b.day ? `${a.day}, ${a.clock}–${b.clock}` : `${a.day} ${a.clock} - ${b.day} ${b.clock}`;
  return `Przez ${durationText(o.end - o.start)} (${span})`;
}

// ---- outages ----------------------------------------------------------------

/** Which outages can take the key down. */
function outageMatters(kind: OutageKind, key: DropKey, salesSource: DiagnoseInput["salesSource"]): boolean {
  switch (kind) {
    case "site":
      return key !== "clicks";
    case "ga4":
      return key === "sessions" || ((key === "orders" || key === "sales") && salesSource !== "shop");
    case "checkout":
      return key === "orders" || key === "sales";
    case "shop-feed":
      return (key === "orders" || key === "sales") && salesSource === "shop";
  }
}

/**
 * Share of the window's visits an outage set took out: the overlapping hours,
 * day hours weighing more than night ones, overlaps between outages counted
 * once. 0-0.95.
 */
function lostShare(outages: readonly Outage[], dates: readonly string[], offsetMin: number): number {
  if (outages.length === 0) return 0;
  const H = 3_600_000;
  let lost = 0;
  for (const date of dates) {
    const dayStart = Date.parse(`${date}T00:00:00Z`) - offsetMin * 60_000;
    for (let h = 0; h < 24; h++) {
      const s = dayStart + h * H;
      const e = s + H;
      // Union of the outages inside this hour.
      const parts = outages
        .map((o) => [Math.max(s, o.start), Math.min(e, o.end)] as const)
        .filter(([a, b]) => b > a)
        .sort((x, y) => x[0] - y[0]);
      let covered = 0;
      let reach = s;
      for (const [a, b] of parts) {
        const from = Math.max(a, reach);
        if (b > from) covered += b - from;
        reach = Math.max(reach, b);
      }
      lost += (covered / H) * (h >= 7 && h <= 22 ? DAY_HOUR_WEIGHT : NIGHT_HOUR_WEIGHT);
    }
  }
  const dayWeight = 16 * DAY_HOUR_WEIGHT + 8 * NIGHT_HOUR_WEIGHT;
  return Math.min(0.95, lost / (dayWeight * dates.length));
}

// ---- the diagnosis ------------------------------------------------------------

/** Ties fall back to this order: the most urgent to check first. */
export const CAUSE_PRIORITY: readonly CauseId[] = ["tracking", "spend", "fatigue", "ctr", "cpm", "mix", "cr", "aov"];

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round2 = (x: number) => Math.round(x * 100) / 100;

const TRACKING_COPY: Record<TrackingKind, { title: string; short: string; action: string }> = {
  site: {
    title: "Strona nie działała",
    short: "przerwa w działaniu strony",
    action: "Sprawdzamy serwer i hosting, żeby przerwa się nie powtórzyła.",
  },
  ga4: {
    title: "Analytics nie liczył wizyt",
    short: "przerwa w pomiarze Analytics",
    action: "Sprawdzamy tag Google (gtag / GTM) na stronie.",
  },
  checkout: {
    title: "Koszyk lub płatności nie działały",
    short: "przerwa w koszyku lub płatnościach",
    action: "Sprawdzamy koszyk i bramkę płatności.",
  },
  "shop-feed": {
    title: "Sklep nie przesyłał zamówień",
    short: "przerwa w danych ze sklepu",
    action: "Sprawdzamy zadanie, które wysyła sprzedaż ze sklepu do panelu.",
  },
  incomplete: {
    title: "Dane za wczoraj są jeszcze niepełne",
    short: "niepełne dane za wczoraj",
    action: "Odświeżamy dane, a jeśli to nie pomoże - sprawdzamy połączenie.",
  },
  visits: {
    title: "Pomiar albo strona",
    short: "pomiar albo strona",
    action: "Sprawdzamy tag Google na stronie i czy strona otwiera się z reklam.",
  },
  orders: {
    title: "Koszyk albo pomiar zakupów",
    short: "koszyk albo pomiar zakupów",
    action: "Sprawdzamy koszyk, płatności i zdarzenie zakupu w Analytics.",
  },
};

const OUTAGE_LINE: Record<OutageKind, (when: string, ongoing: boolean) => string> = {
  site: (w, on) =>
    on ? `${w} strona nie odpowiada - kto wchodzi, widzi błąd.` : `${w} strona nie odpowiadała - kto wtedy wchodził, widział błąd.`,
  ga4: (w, on) => `${w} Analytics nie ${on ? "widzi" : "widział"} nikogo na stronie, choć reklamy ${on ? "klikają" : "klikały"}.`,
  checkout: (w, on) => `${w} nikt nie ${on ? "kupuje" : "kupił"}, choć ludzie ${on ? "dodają" : "dodawali"} produkty do koszyka.`,
  "shop-feed": (w, on) =>
    `${w} sklep nie ${on ? "przesyła" : "przesyłał"} sprzedaży do panelu - część zamówień może jeszcze dojść.`,
};

const INCOMPLETE_SOURCE: Record<"ads" | "ga4" | "shop", string> = {
  ads: "Dane z reklam",
  ga4: "Dane z Analytics",
  shop: "Dane ze sklepu",
};

/** The source the key's own numbers come from. */
function keySource(key: DropKey, salesSource: DiagnoseInput["salesSource"]): "ads" | "ga4" | "shop" {
  if (key === "clicks") return "ads";
  if (key === "sessions") return "ga4";
  return salesSource === "shop" ? "shop" : "ga4";
}

/** Each level's source, to drop the ones still filling in. */
function levelSource(level: Level, salesSource: DiagnoseInput["salesSource"]): "ads" | "ga4" | "shop" {
  if (ADS_LEVELS.has(level)) return "ads";
  if (level === "sessions") return "ga4";
  return salesSource === "shop" ? "shop" : "ga4";
}

function buildCampaignNote(
  input: DiagnoseInput,
  dates: readonly string[],
  accountUsual: number
): string {
  const campaigns = input.campaigns;
  if (!campaigns || accountUsual <= 0) return "";
  // A campaign's usual day: the same weekday of the last 4 weeks, a day the
  // account reported but the campaign didn't being 0.
  const known = (d: string) => num(input.days[d]?.spend) !== null;
  const rows: Array<{ name: string; actual: number; usual: number }> = [];
  for (const c of Object.values(campaigns)) {
    let actual = 0;
    let usual = 0;
    let ok = true;
    for (const date of dates) {
      actual += c.spend[date] ?? 0;
      const weeks: number[] = [];
      for (let w = 1; w <= BASELINE_WEEKS; w++) {
        const d = addDaysIso(date, -7 * w);
        if (known(d)) weeks.push(c.spend[d] ?? 0);
      }
      if (weeks.length < MIN_BASELINE_WEEKS) {
        ok = false;
        break;
      }
      usual += typical(weeks);
    }
    if (ok && usual >= CAMPAIGN_MIN_SHARE * accountUsual) rows.push({ name: c.name, actual, usual });
  }
  const stopped = rows
    .filter((r) => r.actual <= STOPPED_SHARE * r.usual)
    .sort((a, b) => b.usual - a.usual);
  if (stopped.length === 1) {
    return ` Kampania „${stopped[0].name}” nic nie wydała - jest wstrzymana albo wyczerpała budżet.`;
  }
  if (stopped.length > 1) {
    const names =
      stopped.length === 2
        ? `„${stopped[0].name}” i „${stopped[1].name}”`
        : `„${stopped[0].name}”, „${stopped[1].name}” i jeszcze ${stopped.length - 2}`;
    return ` Kampanie ${names} nic nie wydały - są wstrzymane albo wyczerpały budżet.`;
  }
  const cut = rows
    .map((r) => ({ ...r, lost: r.usual - r.actual }))
    .filter((r) => r.lost > 0 && r.actual / r.usual - 1 <= -DROP_TOLERANCE)
    .sort((a, b) => b.lost - a.lost)[0];
  return cut ? ` Najwięcej ubyło w kampanii „${cut.name}” (${signedPct(cut.actual / cut.usual - 1)}).` : "";
}

/**
 * The card for a client's drop, or null when nothing dropped. Every cause
 * the data can speak to is scored; the strongest leads.
 */
export function diagnoseDrop(input: DiagnoseInput): DropDiagnosis | null {
  const finding = detectDrop(input);
  if (!finding) return null;
  const { key, dates } = finding;
  const offset = input.utcOffsetMin ?? 60;
  const salesSource = input.salesSource ?? null;
  const incomplete = input.incomplete ?? {};
  const when = usualWhen(finding);
  const base = {
    ...finding,
    windowLabel: finding.window === "yesterday" ? "wczoraj" : `ostatnie ${dates.length} dni`,
    headline: headlineOf(finding),
    numbers: numbersOf(finding),
    method: "Porównujemy z tym samym dniem tygodnia w 4 poprzednich tygodniach.",
  };

  // The key's own numbers still arriving: that is the story, and nothing
  // else can be judged on half a day.
  const own = keySource(key, salesSource);
  if (incomplete[own]) {
    const copy = TRACKING_COPY.incomplete;
    return {
      ...base,
      likely: {
        id: "tracking",
        tracking: "incomplete",
        source: own,
        score: INCOMPLETE_SCORE,
        title: copy.title,
        short: copy.short,
        evidence: `${INCOMPLETE_SOURCE[own]} nie odświeżyły się od północy, więc wczorajszy dzień jest pewnie policzony tylko częściowo. Liczby powinny wzrosnąć po kolejnym pobraniu.`,
        action: copy.action,
      },
      also: [],
      unclear: null,
      ruledOut: [],
      unchecked: ["pozostałe przyczyny - sprawdzimy, gdy dane spłyną"],
    };
  }

  // ---- levels and factors ----
  const keyIndex = CHAIN.indexOf(key as Level);
  const aggs = new Map<Level, Agg>();
  for (const level of CHAIN.slice(0, keyIndex + 1)) {
    if (level !== key && incomplete[levelSource(level, salesSource)]) continue;
    const agg = level === key ? { actual: finding.actual, usual: finding.usual } : aggregate(input.days, dates, field(level));
    if (!agg || agg.usual <= 0 || agg.usual / dates.length < LEVEL_MIN[level]) continue;
    aggs.set(level, agg);
  }
  const known = CHAIN.slice(0, keyIndex + 1).filter((l) => aggs.has(l));
  const lnK = ln(finding.actual / finding.usual);
  const factors = new Map<FactorId, Factor>();
  const rootLevel = known[0];
  if (rootLevel) {
    const a = aggs.get(rootLevel)!;
    const f = a.actual / a.usual;
    factors.set(rootLevel === "spend" ? "spend" : "root", { id: rootLevel === "spend" ? "spend" : "root", f, share: ln(f) / lnK });
  }
  for (let i = 1; i < known.length; i++) {
    const from = aggs.get(known[i - 1])!;
    const to = aggs.get(known[i])!;
    if (from.actual <= 0 || from.usual <= 0) continue;
    const f = to.actual / from.actual / (to.usual / from.usual);
    const id = pairId(known[i - 1], known[i]);
    if (!factors.has(id)) factors.set(id, { id, f, share: ln(f) / lnK });
  }
  const fac = (id: FactorId) => factors.get(id) ?? null;
  const moved = (f: Factor | null) => f !== null && f.f <= 1 - CAUSE_MIN_CHANGE;

  const causes: DropCause[] = [];
  const ruledOut: string[] = [];
  const unchecked: string[] = [];
  const add = (c: Omit<DropCause, "score"> & { score: number }) => {
    const score = round2(clamp01(c.score));
    if (score > 0) causes.push({ ...c, score });
  };
  const adsKnown = aggs.has("spend");

  // Ads spent less.
  const spendF = fac("spend");
  if (spendF) {
    const a = aggs.get("spend")!;
    const change = spendF.f - 1;
    if (moved(spendF)) {
      add({
        id: "spend",
        score: spendF.share,
        title: "Reklamy wydały mniej",
        short: `mniejsze wydatki (${signedPct(change)})`,
        evidence: `Na reklamy poszło ${zl(a.actual)}, a zwykle ${when} ok. ${zl(a.usual)} (${signedPct(change)}).${buildCampaignNote(input, dates, a.usual)}`,
        action: "Sprawdzamy budżety, limity i wstrzymane kampanie.",
      });
    } else {
      ruledOut.push(checked("wydatki na reklamy", change, "wydatki na reklamy wyższe niż zwykle", "wydatki na reklamy niższe niż zwykle"));
    }
  } else {
    unchecked.push(incomplete.ads ? "reklamy - dane za wczoraj jeszcze spływają" : "reklamy - za mało danych do porównania");
  }

  // Pricier impressions.
  const cpmF = fac("cpm");
  if (cpmF) {
    const s = aggs.get("spend")!;
    const im = aggs.get("impressions")!;
    const cpmA = (s.actual / im.actual) * 1000;
    const cpmU = (s.usual / im.usual) * 1000;
    const change = 1 / cpmF.f - 1;
    if (change >= CAUSE_MIN_CHANGE) {
      add({
        id: "cpm",
        score: cpmF.share,
        title: "Droższe wyświetlenia",
        short: `droższe wyświetlenia (${signedPct(change)})`,
        evidence: `Tysiąc wyświetleń reklam kosztował ${zl2(cpmA)} zamiast zwykłych ok. ${zl2(cpmU)} (${signedPct(change)}) - za te same pieniądze reklamy widzi mniej osób.`,
        action: "Sprawdzamy konkurencję w aukcjach, grupy odbiorców i stawki.",
      });
    } else {
      ruledOut.push(checked("koszt wyświetleń", change, "wyświetlenia droższe niż zwykle", "wyświetlenia tańsze niż zwykle"));
    }
  }

  // Lower CTR - or fatigue behind it.
  const ctrF = fac("ctr");
  let freq: { a: number; u: number; f: number } | null = null;
  if (adsKnown) {
    const fi = aggregate(input.days, dates, field("freqImpressions"));
    const re = aggregate(input.days, dates, field("reach"));
    if (fi && re && fi.usual / dates.length >= MIN_DAILY_FREQ_IMPRESSIONS && re.actual > 0 && re.usual > 0 && fi.actual > 0) {
      const a = fi.actual / re.actual;
      const u = fi.usual / re.usual;
      freq = { a, u, f: a / u };
    }
  }
  if (ctrF) {
    const im = aggs.get("impressions")!;
    const cl = aggs.get("clicks")!;
    const change = ctrF.f - 1;
    if (moved(ctrF)) {
      const fatigue = freq !== null && freq.f - 1 >= FATIGUE_MIN_RISE;
      if (fatigue && freq) {
        add({
          id: "fatigue",
          score: ctrF.share,
          title: "Zmęczenie reklam",
          short: `zmęczenie reklam (częstotliwość ${signedPct(freq.f - 1)})`,
          evidence: `W Meta ta sama osoba widziała reklamy średnio ${times(freq.a)} dziennie zamiast zwykłych ok. ${dec1(freq.u)} (${signedPct(freq.f - 1)}), a klikalność spadła o ${absPct(change)} - odbiorcy znają już te kreacje.`,
          action: "Czas na nowe kreacje albo szerszą grupę odbiorców.",
        });
      } else {
        add({
          id: "ctr",
          score: ctrF.share,
          title: "Niższa klikalność",
          short: `niższa klikalność (${signedPct(change)})`,
          evidence: `Kliknięciem kończyło się ${pct2(cl.actual / im.actual)} wyświetleń reklam zamiast zwykłych ${pct2(cl.usual / im.usual)} (${signedPct(change)}).`,
          action: "Sprawdzamy kreacje, teksty i dopasowanie odbiorców.",
        });
        if (freq) ruledOut.push(checked("częstotliwość", freq.f - 1, "częstotliwość wyższa niż zwykle", "częstotliwość niższa niż zwykle"));
      }
    } else {
      ruledOut.push(checked("klikalność", change, "klikalność wyższa niż zwykle", "klikalność niższa niż zwykle"));
      if (freq) ruledOut.push(checked("częstotliwość", freq.f - 1, "częstotliwość wyższa niż zwykle", "częstotliwość niższa niż zwykle"));
    }
    if (!freq) unchecked.push("częstotliwość - brak danych z Meta");
  }

  // Outages the guards saw, overlapping the window: the share of the
  // window's visits they took out, against the drop.
  const tracking: Array<{ kind: TrackingKind; score: number; evidence: string }> = [];
  const relevant = (input.outages ?? []).filter((o) => outageMatters(o.kind, key, salesSource));
  const lost = lostShare(relevant, dates, offset);
  let outage: (typeof tracking)[number] | null = null;
  if (lost > 0) {
    // The one that covered most leads the wording.
    const lead = relevant
      .map((o) => ({ o, lost: lostShare([o], dates, offset) }))
      .sort((a, b) => b.lost - a.lost)[0].o;
    outage = {
      kind: lead.kind,
      score: ln(1 - lost) / lnK,
      evidence: OUTAGE_LINE[lead.kind](outageWhen(lead, offset), lead.ongoing === true),
    };
    tracking.push(outage);
  }
  /** How much of the drop the outage already explains (0-1). */
  const outageExplains = outage ? clamp01(outage.score) : 0;

  // Visits per ad click: traffic outside the ads, or the tag / the site.
  const visitsF = fac("visits");
  if (visitsF) {
    const cl = aggs.get("clicks")!;
    const se = aggs.get("sessions")!;
    const clicksChange = cl.actual / cl.usual - 1;
    const sessionsChange = se.actual / se.usual - 1;
    const clicksSteady = Math.abs(clicksChange) < CAUSE_MIN_CHANGE;
    if (moved(visitsF)) {
      const p = input.paidShare;
      const share = p !== null && p !== undefined && p > 0 && p < 0.95 ? p : null;
      // What the traffic outside the ads did, if paid visits follow the clicks.
      const unpaid = share !== null ? (se.actual / se.usual - share * (cl.actual / cl.usual)) / (1 - share) : null;
      const collapse = visitsF.f <= VISITS_COLLAPSE || (unpaid !== null && unpaid < 0.1);
      const mixConf = collapse ? 0.15 : share !== null ? 0.9 : 0.6;
      const trackConf = collapse ? 0.85 : 0.4;
      const unpaidNote = share !== null && !collapse ? ` Zwykle dają ok. ${Math.round((1 - share) * 100)}% ruchu.` : "";
      add({
        id: "mix",
        // Visits an outage took out are not traffic that went elsewhere.
        score: visitsF.share * mixConf * (1 - outageExplains),
        title: "Mniej wejść spoza reklam",
        short: "mniej wejść spoza reklam",
        evidence: clicksSteady
          ? `Kliknięć w reklamy tyle co zwykle (${signedPct(clicksChange)}), a wizyt o ${absPct(sessionsChange)} mniej - ubyło wejść z wyszukiwarki, bezpośrednich albo z social mediów.${unpaidNote}`
          : `Wizyt ubyło bardziej niż kliknięć w reklamy (${signedPct(sessionsChange)} przy ${signedPct(clicksChange)}) - ubyło też wejść z wyszukiwarki, bezpośrednich albo z social mediów.${unpaidNote}`,
        action: "Sprawdzamy źródła ruchu w Analytics i widoczność w Google.",
      });
      tracking.push({
        kind: "visits",
        score: visitsF.share * trackConf,
        evidence: collapse
          ? `Reklamy dały ${countOf("clicks", cl.actual)}${clicksSteady ? ", tyle co zwykle" : ""}, a Analytics zanotował tylko ${countOf("sessions", se.actual)} (${signedPct(sessionsChange)}). Tak wygląda zepsuty tag Google albo strona, która się nie otwiera.`
          : `Wizyt ubyło bardziej niż kliknięć (${signedPct(sessionsChange)} przy ${signedPct(clicksChange)}) - to może być też częściowa awaria pomiaru albo strony.`,
      });
    } else {
      ruledOut.push("ruch spoza reklam w normie");
    }
  }

  // Conversion rate (shops): the site, the offer or the price - or, if it
  // fell to almost nothing while traffic held, the cart or the purchase tag.
  const crF = fac("cr");
  if (crF) {
    const viaSessions = aggs.has("sessions");
    const from = aggs.get(viaSessions ? "sessions" : "clicks")!;
    const or = aggs.get("orders")!;
    const trafficChange = from.actual / from.usual - 1;
    const steady = Math.abs(trafficChange) < STEADY;
    const change = crF.f - 1;
    if (moved(crF)) {
      const collapse = crF.f <= CR_COLLAPSE && steady;
      const fact = viaSessions
        ? `zamówieniem kończyło się tylko ${pct2(or.actual / from.actual)} wizyt zamiast zwykłych ${pct2(or.usual / from.usual)} (${signedPct(change)})`
        : `zamówień na kliknięcie w reklamę było o ${absPct(change)} mniej niż zwykle`;
      const lead = viaSessions ? "Ruch podobny jak zwykle" : "Kliknięć w reklamy podobnie jak zwykle";
      add({
        id: "cr",
        score: crF.share * (collapse ? 0.5 : 1),
        title: "Niższa konwersja sklepu",
        short: `niższa konwersja (${signedPct(change)})`,
        evidence: steady
          ? `${lead} (${signedPct(trafficChange)}), ale ${fact} - to wskazuje na stronę, ofertę albo ceny.`
          : `${fact.charAt(0).toUpperCase()}${fact.slice(1)}.`,
        action: "Sprawdzamy stronę produktów, ceny, dostępność i koszyk.",
      });
      if (collapse) {
        tracking.push({
          kind: "orders",
          score: crF.share * 0.85,
          evidence: `Ruch jak zwykle (${signedPct(trafficChange)}), a zamówień prawie nie ma (${signedPct(or.actual / or.usual - 1)}). Tak wygląda zepsuty koszyk, płatności albo pomiar zakupów.`,
        });
      }
    } else {
      ruledOut.push(checked("konwersja sklepu", change, "konwersja sklepu wyższa niż zwykle", "konwersja sklepu niższa niż zwykle"));
    }
  }

  // Smaller baskets (shops, sales).
  const aovF = fac("aov");
  if (aovF) {
    const or = aggs.get("orders")!;
    const sa = aggs.get("sales")!;
    const change = aovF.f - 1;
    if (moved(aovF)) {
      add({
        id: "aov",
        score: aovF.share,
        title: "Mniejsze koszyki",
        short: `mniejsze koszyki (${signedPct(change)})`,
        evidence: `Średnie zamówienie to ${zl(sa.actual / or.actual)} zamiast zwykłych ok. ${zl(sa.usual / or.usual)} (${signedPct(change)})${
          Math.abs(or.actual / or.usual - 1) < STEADY ? `, choć zamówień tyle co zwykle (${signedPct(or.actual / or.usual - 1)})` : ""
        }.`,
        action: "Sprawdzamy promocje, darmową dostawę i to, co sprzedaje się najlepiej.",
      });
    } else {
      ruledOut.push(checked("średnie zamówienie", change, "średnie zamówienie wyższe niż zwykle", "średnie zamówienie niższe niż zwykle"));
    }
  }

  if (tracking.length > 0) {
    // An outage a guard saw is the concrete story: it leads the wording
    // whenever there is one; the score is the strongest piece of evidence.
    const best = outage ?? [...tracking].sort((a, b) => b.score - a.score)[0];
    const copy = TRACKING_COPY[best.kind];
    add({
      id: "tracking",
      tracking: best.kind,
      score: Math.max(...tracking.map((t) => t.score)),
      title: copy.title,
      short: copy.short,
      evidence: best.evidence,
      action: copy.action,
    });
  }
  if (!causes.some((c) => c.id === "tracking") && key !== "clicks" && lost === 0) {
    if (input.watched?.site) ruledOut.push("strona działała");
    if (input.watched?.flow) ruledOut.push("pomiar bez przerw");
  }

  // ---- rank ----
  causes.sort((a, b) => b.score - a.score || CAUSE_PRIORITY.indexOf(a.id) - CAUSE_PRIORITY.indexOf(b.id));
  const top = causes[0] ?? null;
  const likely = top && top.score >= LIKELY_MIN ? top : null;
  const partial = causes.filter((c) => c.score >= ALSO_MIN);
  const also = likely ? partial.slice(1, 1 + MAX_ALSO) : partial.slice(0, MAX_ALSO + 1);
  let unclear: string | null = null;
  if (!likely) {
    unclear =
      also.length > 0
        ? "Nie widać jednej przyczyny - złożyło się kilka mniejszych zmian naraz."
        : ruledOut.length > 0
          ? "Nie widać jednej przyczyny - nic z tego, co sprawdzamy, nie odbiega wyraźnie od normy. Spadek może wynikać z popytu: pogody, świąt albo ruchów konkurencji."
          : "Nie widać jednej przyczyny - brakuje danych, żeby to rozstrzygnąć.";
  }
  return { ...base, likely, also, unclear, ruledOut, unchecked };
}

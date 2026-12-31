// Cost spikes: "Od 2 dni kliknięcie w tej kampanii kosztuje o 52% więcej niż
// zwykle we wtorki i środy". Pure and import-free (no "@/", no date
// library): the unit tests run this file directly under Node's type
// stripping. detectAnomalies (lib/alerts/anomalies.ts) feeds it the ads_daily
// rows it already read and puts the cards next to the other alerts.
//
// What it catches: one campaign paying clearly more for each click (CPC) or
// each thousand views (CPM) while buying about as much as usual. The account
// streaks (streaks.ts) watch the whole account's CPC; a single campaign
// getting pricier hides in the account total when the others hold.
//
// The method is the streaks' method, per campaign (the helpers are local
// copies - files run under node --test can't import each other):
// - Only FULL days; today is partial and never looked at.
// - A day's usual value is the same weekday over the previous 4 weeks, the
//   median (middle two of four), at least 3 weeks with data - a pricier
//   Saturday is compared with other Saturdays.
// - A day "spiked" when its cost is COST_SPIKE (40%) above usual AND above
//   the Poisson noise of the units bought (clicks for CPC, impressions for
//   CPM), and the units stayed in SIMILAR_VOLUME of usual:
//   - not more than +30% (the streaks' tolerance, a normal week's swing):
//     buying much more costs more per unit by design - a bigger budget or a
//     wider audience, which the spend alerts cover;
//   - not fewer than half: then the story is the clicks that are gone (the
//     campaign clicks alert, -50%), not the price of the ones left. Between
//     the two, a fixed budget that suddenly buys a third fewer clicks is
//     exactly the "same money, less traffic" this alert is for.
// - A spike is the run of such days ending yesterday, at least MIN_RUN_DAYS.
//   One pricey day is auction weather, never an alert.
// - Minimum usual volume (50 zł and 30 clicks or 1 000 views a day), as in
//   streaks.ts: small numbers swing by half on their own.
// - CPM only counts when the clicks didn't make up for it: views getting
//   pricier while the CPC holds just means more clicks per view (normal on
//   Google search). So a CPM card needs the CPC up too (CPC_WITH_CPM), or a
//   campaign that doesn't buy clicks (reach / video).
// - One card per campaign (CPC first: the cost engagement clients read), at
//   most MAX_ALERTS, the most money at stake first.

export type CostMetric = "cpc" | "cpm";

// ---- thresholds -------------------------------------------------------------

/** "nagle rośnie o 40%+": how much pricier each day must be. */
export const COST_SPIKE = 0.4;
/** Units bought against usual: (-50%, +30%] counts as similar (see above). */
export const SIMILAR_VOLUME_DOWN = 0.5;
export const SIMILAR_VOLUME_UP = 0.3;
/** One pricey day is auction weather. */
export const MIN_RUN_DAYS = 2;
/** A week at most: each judged day's baseline stays free of the run itself. */
export const MAX_RUN_DAYS = 7;
export const BASELINE_WEEKS = 4;
export const MIN_BASELINE_WEEKS = 3;
/** Days the detection reads before today (the same window as the streaks). */
export const COST_WINDOW_DAYS = MAX_RUN_DAYS + 7 * BASELINE_WEEKS;
export const NOISE_Z = 2;
/** Minimum usual volume per day (as streaks.ts). 50 zł in grosze. */
export const MIN_DAILY_SPEND = 5_000;
export const MIN_DAILY_CLICKS = 30;
export const MIN_DAILY_IMPRESSIONS = 1_000;
/** A CPM card needs the CPC up at least this much over the same days. */
export const CPC_WITH_CPM = 0.2;
/** "The other number moved" for the hint (the streaks' HINT_TOLERANCE). */
export const HINT_TOLERANCE = 0.2;
/** "Ważne" this deep or this long (the streaks' HIGH_CHANGE / HIGH_DAYS). */
export const HIGH_CHANGE = 0.6;
export const HIGH_DAYS = 3;
export const MAX_ALERTS = 3;

/** Prefix of every cost spike alert id (= notifications_sent alert_key). */
export const COST_ID_PREFIX = "cost-";

// ---- input ------------------------------------------------------------------

/** One campaign on one day (ads_daily). */
export interface CostDay {
  /** Grosze. */
  spend: number;
  clicks: number;
  impressions: number;
}

export interface CampaignSeries {
  campaignId: string;
  name: string;
  /** ads_daily.provider ("meta_ads", "google_ads", "tiktok_ads"). */
  provider: string | null;
  days: Readonly<Record<string, CostDay>>;
}

export interface CostInput {
  /** Today in Warsaw, "yyyy-MM-dd". Excluded: it is a partial day. */
  today: string;
  campaigns: readonly CampaignSeries[];
}

// ---- dates ------------------------------------------------------------------

/** "2026-11-07" + n days, UTC arithmetic. */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday. */
function weekday(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

// ---- baseline and judgement -------------------------------------------------

type Value = (d: CostDay) => number | null;

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const field =
  (k: keyof CostDay): Value =>
  (d) =>
    num(d[k]);

const cpcOf: Value = (d) => {
  const s = num(d.spend);
  const c = num(d.clicks);
  return s !== null && c !== null && c > 0 ? s / c : null;
};

const cpmOf: Value = (d) => {
  const s = num(d.spend);
  const i = num(d.impressions);
  return s !== null && i !== null && i > 0 ? (s / i) * 1000 : null;
};

const ctrOf: Value = (d) => {
  const c = num(d.clicks);
  const i = num(d.impressions);
  return c !== null && i !== null && i > 0 ? c / i : null;
};

interface MetricDef {
  value: Value;
  units: keyof CostDay;
  minUnits: number;
}

const METRICS: Record<CostMetric, MetricDef> = {
  cpc: { value: cpcOf, units: "clicks", minUnits: MIN_DAILY_CLICKS },
  cpm: { value: cpmOf, units: "impressions", minUnits: MIN_DAILY_IMPRESSIONS },
};

/** Median of the weeks: the middle two of 4 averaged, the middle of 3. */
function typical(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Usual value of `date`: the same weekday over the previous 4 weeks. */
export function usualOn(
  days: Readonly<Record<string, CostDay>>,
  date: string,
  value: Value
): number | null {
  const weeks: number[] = [];
  for (let w = 1; w <= BASELINE_WEEKS; w++) {
    const day = days[addDaysIso(date, -7 * w)];
    const v = day ? value(day) : null;
    if (v !== null) weeks.push(v);
  }
  return weeks.length >= MIN_BASELINE_WEEKS ? typical(weeks) : null;
}

export interface CostJudgedDay {
  date: string;
  /** Cost per unit (grosze per click / per 1 000 views). */
  actual: number;
  usual: number;
  /** Signed cost change, e.g. +0.52. */
  change: number;
  units: number;
  usualUnits: number;
  spend: number;
  /** Clearly pricier at a similar volume. */
  spiked: boolean;
}

/** One metric of one campaign on one day, or null when it can't be judged. */
export function judgeCostDay(
  days: Readonly<Record<string, CostDay>>,
  metric: CostMetric,
  date: string
): CostJudgedDay | null {
  const def = METRICS[metric];
  const day = days[date];
  if (!day) return null;
  const actual = def.value(day);
  if (actual === null) return null;
  const usual = usualOn(days, date, def.value);
  const usualUnits = usualOn(days, date, field(def.units));
  const usualSpend = usualOn(days, date, field("spend"));
  if (usual === null || usual <= 0 || usualUnits === null || usualSpend === null) return null;
  if (usualUnits < def.minUnits || usualSpend < MIN_DAILY_SPEND) return null;

  const units = num(day[def.units]) ?? 0;
  const change = actual / usual - 1;
  const volume = units / usualUnits - 1;
  const similar = volume > -SIMILAR_VOLUME_DOWN && volume <= SIMILAR_VOLUME_UP;
  const spiked = similar && change >= COST_SPIKE && change >= NOISE_Z / Math.sqrt(usualUnits);
  return { date, actual, usual, change, units, usualUnits, spend: num(day.spend) ?? 0, spiked };
}

export type CostHint = "ads-weaker" | "auction" | "both" | "unclear" | "views";

export interface CostSpike {
  metric: CostMetric;
  campaignId: string;
  name: string;
  provider: string | null;
  /** The run, oldest first; the last day is yesterday. */
  daily: CostJudgedDay[];
  dates: string[];
  start: string;
  end: string;
  days: number;
  /** Ran through the whole scan: it may be longer than MAX_RUN_DAYS. */
  capped: boolean;
  /** Signed: sum(actual) / sum(usual) - 1, like a streak's cost metric. */
  change: number;
  /** Averages over the run's days (grosze per click / per 1 000 views). */
  actual: number;
  usual: number;
  /** Units bought over the run, and the usual for those days. */
  units: number;
  usualUnits: number;
  /** Paid above the usual price for what was bought, grosze. */
  extraCost: number;
  /** Over the same days, against usual: CTR, CPM and CPC (null = unknown). */
  ctrChange: number | null;
  cpmChange: number | null;
  cpcChange: number | null;
  ctrActual: number | null;
  ctrUsual: number | null;
  spend: number;
  hint: CostHint;
}

/** sum(actual) / sum(usual) - 1 over `dates`, null when a day can't say. */
function movedOver(
  days: Readonly<Record<string, CostDay>>,
  dates: readonly string[],
  value: Value
): { change: number; actual: number; usual: number } | null {
  let actual = 0;
  let usual = 0;
  for (const date of dates) {
    const day = days[date];
    const a = day ? value(day) : null;
    const u = usualOn(days, date, value);
    if (a === null || u === null) return null;
    actual += a;
    usual += u;
  }
  if (usual <= 0) return null;
  return { change: actual / usual - 1, actual: actual / dates.length, usual: usual / dates.length };
}

/** Where to look, from CTR and CPM on the same days (CPC = CPM / CTR). */
export function chooseCostHint(
  metric: CostMetric,
  ctrChange: number | null,
  cpmChange: number | null
): CostHint {
  if (metric === "cpm") return "views";
  const weaker = ctrChange !== null && ctrChange <= -HINT_TOLERANCE;
  const pricier = cpmChange !== null && cpmChange >= HINT_TOLERANCE;
  if (weaker && pricier) return "both";
  if (weaker) return "ads-weaker";
  if (pricier) return "auction";
  return "unclear";
}

function runOf(
  campaign: CampaignSeries,
  metric: CostMetric,
  yesterday: string
): CostJudgedDay[] {
  const run: CostJudgedDay[] = [];
  for (let i = 0; i < MAX_RUN_DAYS; i++) {
    const day = judgeCostDay(campaign.days, metric, addDaysIso(yesterday, -i));
    if (!day || !day.spiked) break;
    run.push(day);
  }
  return run.reverse();
}

/** The campaign's spike, CPC first, or null. */
export function findCostSpike(today: string, campaign: CampaignSeries): CostSpike | null {
  const yesterday = addDaysIso(today, -1);
  for (const metric of ["cpc", "cpm"] as const) {
    const run = runOf(campaign, metric, yesterday);
    if (run.length < MIN_RUN_DAYS) continue;
    const dates = run.map((d) => d.date);
    const cpc = movedOver(campaign.days, dates, cpcOf);
    const cpm = movedOver(campaign.days, dates, cpmOf);
    const ctr = movedOver(campaign.days, dates, ctrOf);
    if (metric === "cpm") {
      // Clicks too few to judge a CPC: a reach / video campaign, CPM is its
      // price. Otherwise the CPC must have risen with it.
      const buysClicks = dates.every((d) => {
        const u = usualOn(campaign.days, d, field("clicks"));
        return u !== null && u >= MIN_DAILY_CLICKS;
      });
      if (buysClicks && (cpc === null || cpc.change < CPC_WITH_CPM)) continue;
    }
    const sumActual = run.reduce((a, d) => a + d.actual, 0);
    const sumUsual = run.reduce((a, d) => a + d.usual, 0);
    const per = metric === "cpm" ? 1000 : 1;
    const extraCost = run.reduce((a, d) => a + Math.max(0, d.spend - (d.units / per) * d.usual), 0);
    const ctrChange = ctr?.change ?? null;
    const cpmChange = cpm?.change ?? null;
    return {
      metric,
      campaignId: campaign.campaignId,
      name: campaign.name,
      provider: campaign.provider,
      daily: run,
      dates,
      start: run[0].date,
      end: run[run.length - 1].date,
      days: run.length,
      capped: run.length === MAX_RUN_DAYS,
      change: sumActual / sumUsual - 1,
      actual: sumActual / run.length,
      usual: sumUsual / run.length,
      units: run.reduce((a, d) => a + d.units, 0),
      usualUnits: run.reduce((a, d) => a + d.usualUnits, 0),
      extraCost,
      ctrChange,
      cpmChange,
      cpcChange: cpc?.change ?? null,
      ctrActual: ctr?.actual ?? null,
      ctrUsual: ctr?.usual ?? null,
      spend: run.reduce((a, d) => a + d.spend, 0),
      hint: chooseCostHint(metric, ctrChange, cpmChange),
    };
  }
  return null;
}

/** Every campaign's spike, the most money at stake first, at most MAX_ALERTS. */
export function findCostSpikes(input: CostInput): CostSpike[] {
  const out: CostSpike[] = [];
  for (const c of input.campaigns) {
    const hit = findCostSpike(input.today, c);
    if (hit) out.push(hit);
  }
  return out.sort((a, b) => b.extraCost - a.extraCost).slice(0, MAX_ALERTS);
}

// ---- Polish wording (local copies of streaks.ts) ------------------------------

const WEEKDAYS_PLURAL = ["niedziele", "poniedziałki", "wtorki", "środy", "czwartki", "piątki", "soboty"];
const WEEKDAYS_ONE = ["niedzielę", "poniedziałek", "wtorek", "środę", "czwartek", "piątek", "sobotę"];

const prep = (word: string) => (/^w[^aeiouyąęó]/i.test(word) ? "we" : "w");

function joinPl(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} i ${items[items.length - 1]}`;
}

/** " we wtorki i środy" / " w te dni tygodnia" / "" (a whole week). */
function weekdaysPhrase(dates: readonly string[]): string {
  if (dates.length >= 7) return "";
  if (dates.length >= 4) return " w te dni tygodnia";
  const names = dates.map((d) => WEEKDAYS_PLURAL[weekday(d)]);
  return ` ${prep(names[0])} ${joinPl(names)}`;
}

/** "We wtorek i środę" / "W ostatnich 5 dniach" / "W ostatnim tygodniu". */
function whenPhrase(dates: readonly string[]): string {
  if (dates.length >= 7) return "W ostatnim tygodniu";
  if (dates.length >= 4) return `W ostatnich ${dates.length} dniach`;
  const names = dates.map((d) => WEEKDAYS_ONE[weekday(d)]);
  const p = prep(names[0]);
  return `${p[0].toUpperCase()}${p.slice(1)} ${joinPl(names)}`;
}

/** Thousands grouped with a space ("12 400"); the card keeps them together. */
function groupThousands(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}${String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")}`;
}

/** Złote with grosze: "1,85 zł". */
function zl2(grosze: number): string {
  const r = Math.round(grosze);
  const whole = groupThousands(Math.floor(Math.abs(r) / 100));
  return `${r < 0 ? "-" : ""}${whole},${String(Math.abs(r) % 100).padStart(2, "0")} zł`;
}

/** 0.0192 -> "1,92%". */
function pct(rate: number): string {
  return `${(rate * 100).toFixed(2).replace(".", ",")}%`;
}

const wholePct = (change: number) => Math.round(Math.abs(change) * 100);

/** Within this the copy says "podobnej liczbie"; past it, "mniej" / "nieco więcej". */
const SIMILAR_WORDS = 0.15;

export type CostSeverity = "high" | "medium";

export interface CostAlert {
  /** "cost-<metric>-<campaign>-<first day>": the same while the run lasts. */
  id: string;
  metric: CostMetric;
  /** Anomaly.metric. */
  label: string;
  severity: CostSeverity;
  /** Signed percent, e.g. +52.3. */
  changePct: number;
  title: string;
  description: string;
  why: string;
  action: string;
  hint: CostHint;
  start: string;
  end: string;
  days: number;
  campaignId: string;
  name: string;
  provider: string | null;
}

/** Ważne this deep or this long, else Informacja (never Pilne: nothing broke). */
export function costSeverity(s: Pick<CostSpike, "change" | "days">): CostSeverity {
  return s.change >= HIGH_CHANGE || s.days >= HIGH_DAYS ? "high" : "medium";
}

/** "Od 2 dni kliknięcie w tej kampanii kosztuje o 52% więcej niż zwykle we wtorki i środy". */
export function costTitle(s: Pick<CostSpike, "metric" | "dates" | "change" | "capped">): string {
  const lead = s.capped || s.dates.length >= 7 ? "Od tygodnia" : `Od ${s.dates.length} dni`;
  const p = wholePct(s.change);
  const subject =
    s.metric === "cpc"
      ? `kliknięcie w tej kampanii kosztuje o ${p}% więcej`
      : `wyświetlenia w tej kampanii są o ${p}% droższe`;
  return `${lead} ${subject} niż zwykle${weekdaysPhrase(s.dates)}`;
}

/**
 * "Kliknięć było podobnie: 474 wobec ok. 480." - the "same traffic" half of
 * the story, its own short sentence (one "a zwykle" per description).
 */
function volumePhrase(s: Pick<CostSpike, "metric" | "units" | "usualUnits">): string {
  // "kliknięć było": genitive plural whatever the count.
  const what = s.metric === "cpc" ? "Kliknięć" : "Wyświetleń";
  const moved = s.usualUnits > 0 ? s.units / s.usualUnits - 1 : 0;
  const how = moved < -SIMILAR_WORDS ? "mniej" : moved > SIMILAR_WORDS ? "nieco więcej" : "podobnie";
  return `${what} było ${how}: ${groupThousands(s.units)} wobec ok. ${groupThousands(s.usualUnits)}.`;
}

const METHOD =
  "To nie jeden droższy dzień: każdy z nich wypadł wyraźnie drożej niż ten sam dzień tygodnia w poprzednich 4 tygodniach.";

const WHY: Record<CostMetric, string> = {
  cpc: "Za ten sam budżet dostajemy mniej kliknięć, czyli mniej osób trafia na stronę.",
  cpm: "Za te same pieniądze reklamy zobaczy mniej osób.",
};

function hintText(s: Pick<CostSpike, "hint" | "ctrActual" | "ctrUsual" | "cpmChange">): string {
  const ctrFromTo =
    s.ctrActual !== null && s.ctrUsual !== null ? ` (klikalność spadła z ${pct(s.ctrUsual)} do ${pct(s.ctrActual)})` : "";
  const views = s.cpmChange !== null ? ` (o ${wholePct(s.cpmChange)}%)` : "";
  switch (s.hint) {
    case "ads-weaker":
      return `Reklamy są rzadziej klikane${ctrFromTo}, więc każde kliknięcie wychodzi drożej. Sprawdzamy kreacje i to, komu się wyświetlają; w razie potrzeby przygotujemy nowe.`;
    case "auction":
      return `Drożeją same wyświetlenia${views}, a klikalność się trzyma, więc w aukcjach przybyło konkurencji (to typowe przed świętami i w sezonie). Sprawdzamy stawki i grupy odbiorców; w razie potrzeby przesuniemy część budżetu do tańszych kampanii.`;
    case "both":
      return `Drożeją wyświetlenia${views} i reklamy są rzadziej klikane${ctrFromTo}. Sprawdzamy kreacje, stawki i konkurencję w aukcjach.`;
    case "views":
      return "Sprawdzamy, czy nie zawęziła się grupa odbiorców, czy nie zmieniły się stawki i czy w aukcjach nie przybyło konkurencji (np. przed świętami). W razie potrzeby poszerzymy grupę albo przesuniemy budżet.";
    case "unclear":
      return "Sprawdzamy zmiany w kampanii z ostatnich dni (stawki, budżet, grupy odbiorców) i konkurencję w aukcjach.";
  }
}

export function buildCostAlert(s: CostSpike): CostAlert {
  const numbers =
    s.metric === "cpc"
      ? `kliknięcie kosztowało średnio ${zl2(s.actual)}, a zwykle w te dni ${zl2(s.usual)}`
      : `tysiąc wyświetleń kosztował średnio ${zl2(s.actual)}, a zwykle w te dni ${zl2(s.usual)}`;
  return {
    id: `${COST_ID_PREFIX}${s.metric}-${s.campaignId}-${s.start}`,
    metric: s.metric,
    label: s.metric === "cpc" ? "CPC" : "CPM",
    severity: costSeverity(s),
    changePct: s.change * 100,
    title: costTitle(s),
    description: `${whenPhrase(s.dates)}: ${numbers}. ${volumePhrase(s)}`,
    why: `${WHY[s.metric]} ${METHOD}`,
    action: hintText(s),
    hint: s.hint,
    start: s.start,
    end: s.end,
    days: s.days,
    campaignId: s.campaignId,
    name: s.name,
    provider: s.provider,
  };
}

/**
 * "cost-cpc-123-" from "cost-cpc-123-2026-11-03": the alert_key prefix of
 * every e-mail about this campaign's run of that metric (null: not a cost
 * id, or an id a LIKE pattern can't carry safely). notify-alerts treats the
 * run as told once such an e-mail went out after its first day.
 */
export function costAnnouncedPrefix(alertId: string): string | null {
  const m = /^cost-(cpc|cpm)-([A-Za-z0-9.:-]+)-\d{4}-\d{2}-\d{2}$/.exec(alertId);
  return m ? `${COST_ID_PREFIX}${m[1]}-${m[2]}-` : null;
}

/** Old 3-days-vs-14 campaign alert (anomalies.ts) a CPC spike stands in for. */
export function supersededByCost(spike: Pick<CostAlert, "metric" | "campaignId">): string | null {
  return spike.metric === "cpc" ? `camp-${spike.campaignId}-cpc` : null;
}

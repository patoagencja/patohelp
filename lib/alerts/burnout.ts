// Burned-out creatives: "Czas na nową kreację w zestawie X". Pure and
// import-free (no "@/", no date library): the unit tests run this file
// directly under Node's type stripping. The read lives in
// lib/alerts/burnout-read.ts; detectAnomalies (lib/alerts/anomalies.ts)
// puts the cards next to the other alerts, so they show on Alerty, in Dziś,
// on the bell and in the alert e-mails.
//
// The signal, plainly: an ad set whose audience sees its ads more and more
// often (frequency up) while fewer and fewer of them click (CTR down), day
// after day. That is the textbook picture of an ad people have seen too many
// times - the fix is a new creative (or a wider audience), not a new bid.
//
// Where the numbers come from: ads_adset_daily (migration 0033), one row per
// Meta ad set per day, synced for every client. ads_ad_daily has ad-level
// frequency but only for shops, and the creative tests already watch single
// ads there, so the ad set is the level every client can get.
//
// Frequency is not stored per ad set: it is derived as impressions / reach of
// the day. That is exactly how Meta defines frequency for a time range, and
// the row's reach comes from the same daily insights request (time_increment
// = 1), so it is the ad set's daily frequency - the same series ads_daily
// keeps per campaign. A frequency over several days can't be rebuilt from
// daily rows (the same person counts once per day), which is why the trend is
// read day by day rather than as a weekly total.
//
// The method:
// - Only FULL days: today is partial and never looked at. The trend must end
//   yesterday - one that already turned is not today's news.
// - The run is the days back from yesterday on which every day-over-day step
//   moved the bad way: frequency up (a dip within FREQUENCY_STEP_TOLERANCE
//   still counts, reach is an estimate) and CTR down (a flat day within
//   CTR_STEP_TOLERANCE still counts). At least MIN_RUN_DAYS, at most
//   MAX_RUN_DAYS ("przez 3-5 dni").
// - Over the run, first day to last: frequency up by MIN_FREQUENCY_RISE and
//   at least MIN_END_FREQUENCY at the end; CTR down by MIN_CTR_DROP and by
//   more than chance (NOISE_Z Poisson deviations of the clicks behind both
//   days' CTR - a 40% drop on 15 clicks a day is weather, on 150 it is not).
// - Weekly rhythm is not wear: many ad sets click worse and repeat more at
//   the weekend. The last day must also be clearly worse than the same
//   weekday a week before (CTR by WEEK_CTR_DROP, frequency not lower), and
//   without that day (new ad set, sync gap) nothing is said.
// - Volume: every day of the run at least MIN_DAILY_IMPRESSIONS, the run at
//   least MIN_DAILY_SPEND a day on average. A day missing or below that ends
//   the run - missing data is never a trend.
// - At most MAX_ALERTS cards, the biggest spenders first: three "new
//   creative" cards are a to-do list, ten are noise.

// ---- thresholds -------------------------------------------------------------

/** Shortest run: two day-over-day moves the same way. */
export const MIN_RUN_DAYS = 3;
/** Longest run reported ("przez 3-5 dni"). */
export const MAX_RUN_DAYS = 5;
/** A day of reach estimates may dip this much and still count as "up". */
export const FREQUENCY_STEP_TOLERANCE = 0.02;
/** A flat day: CTR up by at most this much still counts as "not recovering". */
export const CTR_STEP_TOLERANCE = 0.05;
/** Frequency, first day to last. */
export const MIN_FREQUENCY_RISE = 0.15;
/**
 * At about one view a person a day there is too little repetition to blame
 * wear: a falling CTR there is more likely the offer, the season or the
 * audience, which the other alerts cover.
 */
export const MIN_END_FREQUENCY = 1.3;
/** CTR, first day to last. */
export const MIN_CTR_DROP = 0.2;
/** The drop must also exceed NOISE_Z Poisson deviations (as in streaks.ts). */
export const NOISE_Z = 2;
/** Last day against the same weekday a week before. */
export const WEEK_CTR_DROP = 0.15;
/** Same floor as the account streaks (MIN_DAILY_IMPRESSIONS there). */
export const MIN_DAILY_IMPRESSIONS = 1_000;
/** 50 zł a day (grosze), like MIN_CAMPAIGN_SPEND / MIN_DAILY_SPEND elsewhere. */
export const MIN_DAILY_SPEND = 5_000;
/** A CTR this much lower makes the card "Ważne" (it reaches Dziś and the bell). */
export const HIGH_CTR_DROP = 0.3;
export const MAX_ALERTS = 3;
/** Days the detection reads before today: the run's days and the week-ago guard. */
export const BURNOUT_WINDOW_DAYS = Math.max(MAX_RUN_DAYS, 7) + 1;

/** Prefix of every burnout alert id (= notifications_sent alert_key). */
export const BURNOUT_ID_PREFIX = "burnout-";

// ---- input ------------------------------------------------------------------

/** One ad set on one day (ads_adset_daily). */
export interface AdsetDay {
  /** Grosze. */
  spend: number;
  impressions: number;
  /** Link clicks (all clicks on rows synced before migration 0034). */
  clicks: number;
  /** People reached that day; null when Meta sent none. */
  reach: number | null;
}

export interface AdsetSeries {
  adsetId: string;
  /** As the card names it (the caller drops the campaign's own prefix). */
  adsetName: string;
  campaignId: string | null;
  campaignName: string | null;
  days: Readonly<Record<string, AdsetDay>>;
}

export interface BurnoutInput {
  /** Today in Warsaw, "yyyy-MM-dd". Excluded: it is a partial day. */
  today: string;
  adsets: readonly AdsetSeries[];
}

// ---- dates ------------------------------------------------------------------

/** "2026-11-07" + n days, UTC arithmetic (local copy: this file stays import-free). */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** First day the detection reads. */
export function burnoutWindowStart(today: string): string {
  return addDaysIso(today, -BURNOUT_WINDOW_DAYS);
}

// ---- detection --------------------------------------------------------------

export interface BurnoutDay {
  date: string;
  frequency: number;
  /** Clicks / impressions, e.g. 0.0182. */
  ctr: number;
  clicks: number;
  impressions: number;
  spend: number;
}

/** A day worth reading, or null (no row, too few impressions, no reach). */
export function burnoutDay(date: string, d: AdsetDay | undefined): BurnoutDay | null {
  if (!d) return null;
  const impressions = Number(d.impressions);
  const reach = d.reach === null ? NaN : Number(d.reach);
  if (!Number.isFinite(impressions) || impressions < MIN_DAILY_IMPRESSIONS) return null;
  if (!Number.isFinite(reach) || reach <= 0) return null;
  const clicks = Math.max(0, Number(d.clicks) || 0);
  return {
    date,
    frequency: impressions / reach,
    ctr: clicks / impressions,
    clicks,
    impressions,
    spend: Math.max(0, Number(d.spend) || 0),
  };
}

export interface Burnout {
  adsetId: string;
  adsetName: string;
  campaignId: string | null;
  campaignName: string | null;
  /** The run, oldest first; the last day is yesterday. */
  daily: BurnoutDay[];
  start: string;
  end: string;
  days: number;
  frequencyFrom: number;
  frequencyTo: number;
  ctrFrom: number;
  ctrTo: number;
  /** Signed, first day to last, e.g. -0.42. */
  ctrChange: number;
  frequencyChange: number;
  /** Average spend a day over the run, grosze. */
  dailySpend: number;
}

/** The run of one ad set, or null when it shows no wear. */
export function findBurnout(today: string, adset: AdsetSeries): Burnout | null {
  const yesterday = addDaysIso(today, -1);
  const last = burnoutDay(yesterday, adset.days[yesterday]);
  if (!last) return null;
  const run: BurnoutDay[] = [last];
  for (let i = 1; i < MAX_RUN_DAYS; i++) {
    const date = addDaysIso(yesterday, -i);
    const day = burnoutDay(date, adset.days[date]);
    if (!day) break;
    const next = run[0];
    const frequencyUp = next.frequency >= day.frequency * (1 - FREQUENCY_STEP_TOLERANCE);
    const ctrDown = next.ctr <= day.ctr * (1 + CTR_STEP_TOLERANCE);
    if (!frequencyUp || !ctrDown) break;
    run.unshift(day);
  }
  if (run.length < MIN_RUN_DAYS) return null;

  const first = run[0];
  if (first.ctr <= 0) return null;
  const frequencyChange = last.frequency / first.frequency - 1;
  const ctrChange = last.ctr / first.ctr - 1;
  if (frequencyChange < MIN_FREQUENCY_RISE || last.frequency < MIN_END_FREQUENCY) return null;
  if (-ctrChange < MIN_CTR_DROP) return null;
  const noise = NOISE_Z * Math.sqrt(1 / first.clicks + 1 / Math.max(last.clicks, 1));
  if (-ctrChange < noise) return null;

  const dailySpend = run.reduce((a, d) => a + d.spend, 0) / run.length;
  if (dailySpend < MIN_DAILY_SPEND) return null;

  // The weekly rhythm guard: the same weekday a week before must have been
  // clearly better, or the "trend" may just be the weekend.
  const weekAgoDate = addDaysIso(yesterday, -7);
  const weekAgo = burnoutDay(weekAgoDate, adset.days[weekAgoDate]);
  if (!weekAgo || weekAgo.ctr <= 0) return null;
  if (last.ctr > weekAgo.ctr * (1 - WEEK_CTR_DROP)) return null;
  if (last.frequency < weekAgo.frequency) return null;

  return {
    adsetId: adset.adsetId,
    adsetName: adset.adsetName,
    campaignId: adset.campaignId,
    campaignName: adset.campaignName,
    daily: run,
    start: first.date,
    end: last.date,
    days: run.length,
    frequencyFrom: first.frequency,
    frequencyTo: last.frequency,
    ctrFrom: first.ctr,
    ctrTo: last.ctr,
    ctrChange,
    frequencyChange,
    dailySpend,
  };
}

/** Every worn-out ad set, the biggest spenders first, at most MAX_ALERTS. */
export function findBurnouts(input: BurnoutInput): Burnout[] {
  const out: Burnout[] = [];
  for (const adset of input.adsets) {
    const hit = findBurnout(input.today, adset);
    if (hit) out.push(hit);
  }
  return out.sort((a, b) => b.dailySpend - a.dailySpend).slice(0, MAX_ALERTS);
}

// ---- Polish wording ---------------------------------------------------------

/** 1.43 -> "1,4" (one decimal, Polish comma). */
function frequencyText(f: number): string {
  return f.toFixed(1).replace(".", ",");
}

/** 0.0182 -> "1,82%". */
function ctrText(rate: number): string {
  return `${(rate * 100).toFixed(2).replace(".", ",")}%`;
}

export type BurnoutSeverity = "high" | "medium";

export interface BurnoutAlert {
  /** "burnout-<ad set>-<first day>": the same for every day the run lasts. */
  id: string;
  severity: BurnoutSeverity;
  /** Signed CTR change in percent, e.g. -42.1. */
  changePct: number;
  title: string;
  /** The evidence: frequency and CTR from -> to, over how many days. */
  description: string;
  why: string;
  action: string;
  start: string;
  end: string;
  days: number;
  adsetId: string;
  campaignId: string | null;
  campaignName: string | null;
}

/** "Ważne" for a deep drop (Dziś, the bell), "Informacja" otherwise. */
export function burnoutSeverity(b: Pick<Burnout, "ctrChange">): BurnoutSeverity {
  return -b.ctrChange >= HIGH_CTR_DROP ? "high" : "medium";
}

export function buildBurnoutAlert(b: Burnout): BurnoutAlert {
  return {
    id: `${BURNOUT_ID_PREFIX}${b.adsetId}-${b.start}`,
    severity: burnoutSeverity(b),
    changePct: b.ctrChange * 100,
    title: `Czas na nową kreację w zestawie „${b.adsetName}”`,
    // The headline names the ad set and the card's meta row the days, but
    // e-mails show only title + description: the days stay in here too.
    description:
      `Od ${b.days} dni odbiorcy widzą te reklamy coraz częściej ` +
      `(z ${frequencyText(b.frequencyFrom)} do ${frequencyText(b.frequencyTo)} razy dziennie) ` +
      `i coraz rzadziej w nie klikają (klikalność z ${ctrText(b.ctrFrom)} do ${ctrText(b.ctrTo)}).`,
    why:
      "Reklama się opatrzyła: ci sami ludzie oglądają ją po raz kolejny i coraz rzadziej klikają, " +
      "więc każde kliknięcie wychodzi drożej. To nie jeden słabszy dzień: klikalność spadała dzień po dniu " +
      "i jest wyraźnie niższa niż tydzień wcześniej.",
    action:
      "Przygotowujemy do tego zestawu nową kreację (grafikę albo wideo z nowym tekstem), a obecną wyłączymy, " +
      "gdy nowa zacznie działać. Sprawdzimy też, czy grupa odbiorców nie jest za mała na ten budżet.",
    start: b.start,
    end: b.end,
    days: b.days,
    adsetId: b.adsetId,
    campaignId: b.campaignId,
    campaignName: b.campaignName,
  };
}

/**
 * "burnout-123-" from "burnout-123-2026-11-03": the alert_key prefix of
 * every e-mail about this ad set's run (null: not a burnout id, or an id
 * a LIKE pattern can't carry safely). notify-alerts treats the run as told
 * once such an e-mail went out after its first day, like a streak.
 */
export function burnoutAnnouncedPrefix(alertId: string): string | null {
  const m = /^burnout-([A-Za-z0-9.:-]+)-\d{4}-\d{2}-\d{2}$/.exec(alertId);
  return m ? `${BURNOUT_ID_PREFIX}${m[1]}-` : null;
}

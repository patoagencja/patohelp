import type { AdsetDay, AdsetSeries } from "../alerts/burnout";
import type { DiagDay, DiagnoseInput, Outage } from "../diagnose/drop";
import type { AuditInput } from "../tracking-audit/assess";
import type { TagScan } from "../tracking-audit/detect";
import type { RecapDay, RecapInput, RecordLike } from "../visits/recap";
import type { DemoAds, DemoCampaign, DemoDay, DemoSource } from "./source";

// The demo's "this week" story: a few deterministic events laid over the
// demo source (synthetic or a real shop's profile alike), so the assistant
// features prospects should see come out of the REAL rules on the demo's
// own numbers - nothing on the cards is written by hand:
//
// - a cost spike: the biggest Google campaign pays clearly more per click
//   for the last 3 days at about the same budget (pricier auctions, the
//   click-through rate holds) -> "Od 3 dni kliknięcie ... kosztuje o X% więcej";
// - a burned-out creative: the biggest Meta prospecting campaign gets three
//   fictional ad sets (ads_adset_daily has no demo rows), and its main one
//   is seen more and more often while fewer people click, 5 days running ->
//   "Czas na nową kreację w zestawie ...";
// - budget waste: within one platform, the campaign with the dearest
//   conversion is made clearly dearer (conversions moved to its siblings,
//   the platform's total kept), so "Gdzie przepalamy budżet" has an entry
//   and a "przenieś ok. X zł dziennie" towards a proven cheaper campaign;
// - a drop with one clear cause: yesterday the shop's site was down for a
//   few daytime hours (a fictional site-guard outage), so visits, orders
//   and sales fell by that share while the ads ran as usual ->
//   "Dlaczego spadło? Najpewniej: Strona nie działała".
//
// Everything is relative to the source's own baseline (the same weekday of
// the last 4 weeks, as the detectors read it), so it holds on any shop and
// any date. Random wobble is seeded from the date, like demoRng. Pure and
// import-free apart from types: the unit tests run it directly.

const DAY_MS = 86_400_000;

/** "2026-11-07" + n days. */
export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** The same FNV-1a + LCG generator as demoRng (lib/demo/source.ts). */
function rng(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let s = h >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** 1 ± spread, seeded. */
const wobble = (key: string, spread: number) => 1 - spread + rng(key)() * spread * 2;

/** Median of the weeks: the middle two of 4 averaged (the detectors' baseline). */
function typical(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The same weekday over the previous 4 weeks, at least 3 of them with a value. */
function usualOf(pick: (date: string) => number | null, date: string): number | null {
  const weeks: number[] = [];
  for (let w = 1; w <= 4; w++) {
    const v = pick(addDays(date, -7 * w));
    if (v !== null && Number.isFinite(v)) weeks.push(v);
  }
  return weeks.length >= 3 ? typical(weeks) : null;
}

/** Split `total` by `weights` with largest remainders (as splitExact). */
function splitInt(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (sum <= 0 || total === 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * Math.max(0, w)) / sum);
  const parts = raw.map(Math.floor);
  let left = total - parts.reduce((a, v) => a + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) parts[order[k][1]] += 1;
  return parts;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Warsaw's UTC offset (minutes) on a calendar day, at noon. */
export function warsawOffsetOn(date: string): number {
  const noon = new Date(`${date}T12:00:00Z`);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", hourCycle: "h23" }).format(noon)
  );
  return (hour - 12) * 60;
}

/** Epoch ms of a Warsaw wall-clock minute on `date`. */
export function warsawInstant(date: string, minuteOfDay: number): number {
  return Date.parse(`${date}T00:00:00Z`) - warsawOffsetOn(date) * 60_000 + minuteOfDay * 60_000;
}

// ---- the story ----------------------------------------------------------------

/** Names the cards use; [Polish, English]. */
export type Pair = readonly [string, string];

export interface StoryAdset {
  id: string;
  name: Pair;
  /** The one whose creative wears out. */
  burned: boolean;
  days: Record<string, AdsetDay>;
}

export interface DemoStory {
  /** Yesterday's site outage, Warsaw wall clock (minutes from midnight). */
  outage: { date: string; startMin: number; endMin: number; key: "sales" | "sessions"; drop: number } | null;
  /** The Google campaign whose clicks got pricier, and on which days. */
  costSpike: { campaignId: string; dates: string[] } | null;
  /** The Meta campaign whose main ad set burns out, with its ad sets. */
  burnout: { campaignId: string; run: string[]; adsets: StoryAdset[] } | null;
  /** The campaign with the dearest conversion and the receiver of the move. */
  waste: { campaignId: string; factor: number } | null;
  /** "Twoja ostatnia wizyta": three days ago, in the evening. */
  visit: { date: string; minute: number };
}

export interface StoryOptions {
  /** Campaigns bought for clicks or sales, not on the brand's own name (lib/budget-waste). */
  comparable?: (name: string) => boolean;
}

const DEFAULT_COMPARABLE = (name: string) =>
  !/\bmarka\b|\bbrand(?!\s?lift)|zasi[eę]g|\breach\b|wideo|video|youtube/i.test(name);

/** Ad sets of the burned-out campaign: [share of its spend, name]. The first wears out. */
const ADSETS: Array<{ share: number; name: Pair }> = [
  { share: 0.52, name: ["Lookalike 3% – kupujący", "Lookalike 3% – buyers"] },
  { share: 0.31, name: ["Zainteresowania: RTV i AGD", "Interests: TV & home appliances"] },
  { share: 0.17, name: ["Szeroka grupa 25–54", "Broad audience 25–54"] },
];
/** The worn ad set's click-through rate against its normal before the run (the last 5 days). */
const BURN_CTR_BEFORE = [1, 0.99, 1.01];
/** ...and how often each person saw its ads that day. */
const BURN_FREQ = [1.48, 1.52, 1.5, 1.56, 1.69, 1.84, 2.02, 2.26];

/** The worn ad set's click-through rate: steady, then down day by day to `end` of it. */
function burnCtr(end: number): number[] {
  return [...BURN_CTR_BEFORE, ...Array.from({ length: 5 }, (_, k) => 1 - ((1 - end) * k) / 4)];
}
/** The healthy ad sets' frequency (steady). */
const OTHER_FREQ = [1.24, 1.14];
/** Days of ad sets: the burnout read (8 full days before today). */
const ADSET_DAYS = 8;

/** Cost per click and click-through rate on the spike's 3 days against usual. */
const SPIKE_CPC = [1.52, 1.61, 1.68];
const SPIKE_CTR = [0.97, 0.95, 0.96];

/** Conversion cost of the wasteful campaign against the rest of its platform. */
const WASTE_RATIO = 2.1;
/** Days the waste covers: past the demo's 30-day window. */
const WASTE_DAYS = 35;

/** The outage's middle (14:10 Warsaw) and the drop's floor and ceiling. */
const OUTAGE_MID = 14 * 60 + 10;
const MIN_DROP = 0.36;
const MAX_DROP = 0.6;
/** Daytime hours weigh 1.4 of a plain hour, a day 24.8 (lib/diagnose/drop.ts). */
const DAY_WEIGHT = 24.8;
const DAY_HOUR_WEIGHT = 1.4;

interface Patches {
  camps: Map<string, DemoAds>;
  /** Per date, the change of each provider's totals the campaign patches add up to. */
  delta: Map<string, { meta_ads: DemoAds; google_ads: DemoAds }>;
  /** Yesterday's site numbers scaled by the outage. */
  site: Map<string, number>;
}

const zero = (): DemoAds => ({ spend: 0, clicks: 0, impressions: 0, conversions: 0 });
const keyOf = (id: string, date: string) => `${id}|${date}`;

/**
 * The demo source with the story laid over it, and the story itself on
 * `src.story`. Anything odd in the data costs only the part it touches;
 * the source is never broken by it.
 */
export function withDemoStory(src: DemoSource, opts: StoryOptions = {}): DemoSource {
  try {
    return applyStory(src, opts.comparable ?? DEFAULT_COMPARABLE);
  } catch {
    return src;
  }
}

function applyStory(src: DemoSource, comparable: (name: string) => boolean): DemoSource {
  const today = src.today;
  const yesterday = addDays(today, -1);
  const p: Patches = { camps: new Map(), delta: new Map(), site: new Map() };
  // The week's own sizes, seeded by the date: a demo opened on two days in a
  // row shouldn't read word for word the same.
  const week = rng(`demo-story:${today}`);
  const spikeScale = 0.95 + week() * 0.1;
  const burnEnd = 0.58 + week() * 0.08;
  const freqScale = 0.95 + week() * 0.12;
  const outageShift = Math.round((week() * 80 - 40) / 5) * 5;
  const dropFloor = MIN_DROP + week() * 0.06;
  const campDay = (id: string, date: string): DemoAds | undefined => p.camps.get(keyOf(id, date)) ?? src.campaignDay(id, date);
  const setCamp = (c: DemoCampaign, date: string, next: DemoAds) => {
    const before = campDay(c.id, date);
    if (!before) return;
    p.camps.set(keyOf(c.id, date), next);
    const d = p.delta.get(date) ?? { meta_ads: zero(), google_ads: zero() };
    const t = d[c.provider];
    t.spend += next.spend - before.spend;
    t.clicks += next.clicks - before.clicks;
    t.impressions += next.impressions - before.impressions;
    t.conversions += next.conversions - before.conversions;
    p.delta.set(date, d);
  };
  const spendOver = (id: string, from: string, to: string) => {
    let s = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) s += campDay(id, d)?.spend ?? 0;
    return s;
  };

  // ---- budget waste (first: it only moves conversions, totals stay) ----
  const waste = planWaste(src, comparable, campDay, setCamp, yesterday);

  // ---- cost spike on the biggest Google campaign ----
  const spikeDates = [addDays(yesterday, -2), addDays(yesterday, -1), yesterday];
  let costSpike: DemoStory["costSpike"] = null;
  const google = src.campaigns
    .filter((c) => c.provider === "google_ads" && comparable(c.namePl))
    .sort((a, b) => spendOver(b.id, addDays(today, -14), yesterday) - spendOver(a.id, addDays(today, -14), yesterday));
  for (const c of google) {
    const usual = (date: string) => {
      const pick = (f: (a: DemoAds) => number | null) => usualOf((d) => {
        const a = campDay(c.id, d);
        return a ? f(a) : null;
      }, date);
      return {
        spend: pick((a) => a.spend),
        clicks: pick((a) => a.clicks),
        cpc: pick((a) => (a.clicks > 0 ? a.spend / a.clicks : null)),
        ctr: pick((a) => (a.impressions > 0 ? a.clicks / a.impressions : null)),
      };
    };
    const ok = spikeDates.every((d) => {
      const a = campDay(c.id, d);
      const u = usual(d);
      return a && a.spend >= 8_000 && u.spend !== null && u.spend >= 8_000 && (u.clicks ?? 0) >= 45 && u.cpc && u.ctr;
    });
    if (!ok) continue;
    spikeDates.forEach((d, i) => {
      const a = campDay(c.id, d)!;
      const u = usual(d);
      // About the usual budget (a seasonal dip or peak would make it a
      // story about volume, which the clicks and spend alerts tell).
      const spend = Math.round(clamp(a.spend, 0.95 * u.spend!, 1.8 * u.spend!));
      const clicks = Math.max(1, Math.round(spend / (u.cpc! * SPIKE_CPC[i] * spikeScale)));
      const impressions = Math.max(clicks, Math.round(clicks / (u.ctr! * SPIKE_CTR[i])));
      const conversions = a.clicks > 0 ? Math.min(a.conversions, Math.round((a.conversions * clicks) / a.clicks)) : a.conversions;
      setCamp(c, d, { spend, clicks, impressions, conversions });
    });
    costSpike = { campaignId: c.id, dates: spikeDates };
    break;
  }

  // ---- burned-out creative in the biggest Meta prospecting campaign ----
  const adsetDates = Array.from({ length: ADSET_DAYS }, (_, i) => addDays(today, i - ADSET_DAYS));
  let burnout: DemoStory["burnout"] = null;
  const meta = src.campaigns
    .filter((c) => c.provider === "meta_ads" && comparable(c.namePl))
    .map((c) => ({ c, spend: spendOver(c.id, adsetDates[0], yesterday) }))
    .sort((a, b) => Number(b.c.type === "PROSPECTING") - Number(a.c.type === "PROSPECTING") || b.spend - a.spend);
  for (const { c } of meta) {
    const days = adsetDates.map((d) => campDay(c.id, d));
    if (days.some((a) => !a || a.impressions < 2_600 || a.spend < 12_000 || a.clicks <= 0)) continue;
    const ref = days.reduce((s, a) => s + a!.clicks, 0) / days.reduce((s, a) => s + a!.impressions, 0);
    const adsets: StoryAdset[] = ADSETS.map((s, i) => ({ id: `demo-as-${c.id}-${i + 1}`, name: s.name, burned: i === 0, days: {} }));
    const ctrPath = burnCtr(burnEnd);
    adsetDates.forEach((d, i) => {
      const a = days[i]!;
      const w = ADSETS.map((s, k) => s.share * wobble(`demo-story:adset:${c.id}:${k}:${d}`, 0.03));
      const spend = splitInt(a.spend, w);
      const impressions = splitInt(a.impressions, w);
      // The main ad set clicks a little better than the campaign normally
      // (that's why it got the most money), until it wears out.
      const natural = Math.round(impressions[0] * ref * 1.08);
      const burned = Math.round(impressions[0] * ref * 1.08 * ctrPath[i] * wobble(`demo-story:ctr:${c.id}:${d}`, 0.008));
      const rest = Math.max(0, a.clicks - natural);
      const [b, cc] = splitInt(rest, [impressions[1] * 1.04, impressions[2]]);
      const clicks = [burned, b, cc];
      const freq = [
        BURN_FREQ[i] * freqScale * wobble(`demo-story:freq:${c.id}:${d}`, 0.004),
        OTHER_FREQ[0] * wobble(`demo-story:freq1:${c.id}:${d}`, 0.03),
        OTHER_FREQ[1] * wobble(`demo-story:freq2:${c.id}:${d}`, 0.03),
      ];
      adsets.forEach((s, k) => {
        s.days[d] = {
          spend: spend[k],
          impressions: impressions[k],
          clicks: clicks[k],
          reach: Math.max(1, Math.round(impressions[k] / freq[k])),
        };
      });
      const total = burned + rest;
      if (total !== a.clicks) {
        setCamp(c, d, {
          ...a,
          clicks: total,
          conversions: Math.min(a.conversions, Math.round((a.conversions * total) / a.clicks)),
        });
      }
    });
    burnout = { campaignId: c.id, run: adsetDates.slice(-5), adsets };
    break;
  }

  // ---- yesterday's outage ----
  const outage = planOutage(src, yesterday, p, outageShift, dropFloor);

  const story: DemoStory = {
    outage,
    costSpike,
    burnout,
    waste,
    visit: { date: addDays(today, -3), minute: 19 * 60 + 40 },
  };
  return overlay(src, p, story);
}

function planWaste(
  src: DemoSource,
  comparable: (name: string) => boolean,
  campDay: (id: string, date: string) => DemoAds | undefined,
  setCamp: (c: DemoCampaign, date: string, next: DemoAds) => void,
  yesterday: string
): DemoStory["waste"] {
  const from = addDays(yesterday, -(WASTE_DAYS - 1));
  const totals = new Map<string, DemoAds>();
  let all = 0;
  for (const c of src.campaigns) {
    const t = zero();
    for (let d = from; d <= yesterday; d = addDays(d, 1)) {
      const a = campDay(c.id, d);
      if (!a) continue;
      t.spend += a.spend;
      t.clicks += a.clicks;
      t.impressions += a.impressions;
      t.conversions += a.conversions;
    }
    totals.set(c.id, t);
    all += t.spend;
  }
  if (all <= 0) return null;
  const live = (c: DemoCampaign) => (campDay(c.id, yesterday)?.spend ?? 0) > 0;

  type Pick = { c: DemoCampaign; pool: DemoCampaign[]; ratio: number; convW: number; spendW: number; restSpend: number; restConv: number };
  const picks: Pick[] = [];
  for (const provider of ["meta_ads", "google_ads"] as const) {
    const pool = src.campaigns.filter((c) => c.provider === provider && comparable(c.namePl) && (totals.get(c.id)?.spend ?? 0) > 0);
    const sum = pool.reduce((a, c) => ({ spend: a.spend + totals.get(c.id)!.spend, conv: a.conv + totals.get(c.id)!.conversions }), { spend: 0, conv: 0 });
    for (const c of pool) {
      const t = totals.get(c.id)!;
      const restSpend = sum.spend - t.spend;
      const restConv = sum.conv - t.conversions;
      if (!live(c) || t.spend / all < 0.06 || t.conversions < 12 || restConv < 30 || restSpend <= 0) continue;
      // A receiver must exist: running, proven, clearly cheaper than the platform.
      const avg = sum.spend / Math.max(1, sum.conv);
      const target = pool.some((o) => {
        const ot = totals.get(o.id)!;
        return o !== c && live(o) && ot.conversions >= 25 && ot.spend / ot.conversions <= 0.75 * avg;
      });
      if (!target) continue;
      const ratio = t.spend / t.conversions / (restSpend / restConv);
      picks.push({ c, pool, ratio, convW: t.conversions, spendW: t.spend, restSpend, restConv });
    }
  }
  // Meta first: a prospecting campaign next to retargeting is the textbook case.
  const pick = picks.sort((a, b) => Number(b.c.provider === "meta_ads") - Number(a.c.provider === "meta_ads") || b.ratio - a.ratio)[0];
  if (!pick) return null;
  if (pick.ratio >= WASTE_RATIO) return { campaignId: pick.c.id, factor: 1 };

  // Conversions W must keep for its cost to be WASTE_RATIO x the rest's,
  // the rest taking over what W loses (the platform's total stays).
  const keep = (pick.spendW * (pick.restConv + pick.convW)) / (WASTE_RATIO * pick.restSpend + pick.spendW);
  const factor = clamp(keep / pick.convW, 0.2, 1);
  const others = pick.pool.filter((o) => o !== pick.c);
  for (let d = from; d <= yesterday; d = addDays(d, 1)) {
    const a = campDay(pick.c.id, d);
    if (!a || a.conversions <= 0) continue;
    const kept = Math.round(a.conversions * factor);
    const moved = a.conversions - kept;
    if (moved <= 0) continue;
    const days = others.map((o) => campDay(o.id, d));
    const parts = splitInt(moved, days.map((x) => (x ? x.conversions + x.clicks / 200 : 0)));
    setCamp(pick.c, d, { ...a, conversions: kept });
    others.forEach((o, i) => {
      const x = days[i];
      if (x && parts[i] > 0) setCamp(o, d, { ...x, conversions: x.conversions + parts[i] });
    });
  }
  return { campaignId: pick.c.id, factor };
}

function planOutage(src: DemoSource, yesterday: string, p: Patches, shift: number, floor: number): DemoStory["outage"] {
  const y = src.day(yesterday);
  if (!y) return null;
  const usual = (f: (d: DemoDay) => number | null) => usualOf((date) => {
    const d = src.day(date);
    return d ? f(d) : null;
  }, yesterday);
  const orders = usual((d) => (d.hasSales ? d.orders : null));
  const sales = usual((d) => (d.hasSales ? d.revenue : null));
  const sessions = usual((d) => (d.hasSite ? d.sessions : null));
  let key: "sales" | "sessions";
  let drop: number;
  let factor: number;
  if (y.hasSales && orders !== null && orders >= 5 && sales !== null && sales >= 50_000 && y.revenue > 0) {
    key = "sales";
    // Past the detectors' Poisson wobble of the orders, with a margin.
    drop = clamp(Math.max(floor, 2.3 / Math.sqrt(orders)), MIN_DROP, MAX_DROP);
    factor = ((1 - drop) * sales) / y.revenue;
  } else if (y.hasSite && sessions !== null && sessions >= 30 && y.sessions > 0) {
    key = "sessions";
    drop = floor;
    factor = ((1 - drop) * sessions) / y.sessions;
  } else {
    return null;
  }
  // Never more than it was, and an outage always costs something.
  p.site.set(yesterday, clamp(factor, 0.25, 0.9));
  // Daytime hours that take out `drop` of a day's visits.
  const minutes = Math.round(Math.min(15.5, (drop * DAY_WEIGHT) / DAY_HOUR_WEIGHT) * 60);
  const startMin = Math.round((OUTAGE_MID + shift - minutes / 2) / 5) * 5;
  const endMin = startMin + Math.round(minutes / 5) * 5;
  return { date: yesterday, startMin, endMin, key, drop };
}

function overlay(src: DemoSource, p: Patches, story: DemoStory): DemoSource {
  const add = (a: DemoAds, b: DemoAds): DemoAds => ({
    spend: a.spend + b.spend,
    clicks: a.clicks + b.clicks,
    impressions: a.impressions + b.impressions,
    conversions: a.conversions + b.conversions,
  });
  const patchDay = (d: DemoDay | undefined): DemoDay | undefined => {
    // Today is partial and never patched: its totals stay the sums of its campaigns.
    if (!d || d.date >= src.today) return d;
    const delta = p.delta.get(d.date);
    const scale = p.site.get(d.date);
    if (!delta && scale === undefined) return d;
    const metaAds = delta ? add(d.meta, delta.meta_ads) : d.meta;
    const googleAds = delta ? add(d.google, delta.google_ads) : d.google;
    const s = scale ?? 1;
    return {
      ...d,
      meta: metaAds,
      google: googleAds,
      spend: metaAds.spend + googleAds.spend,
      clicks: metaAds.clicks + googleAds.clicks,
      impressions: metaAds.impressions + googleAds.impressions,
      conversions: metaAds.conversions + googleAds.conversions,
      sessions: Math.round(d.sessions * s),
      orders: Math.round(d.orders * s),
      revenue: Math.round(d.revenue * s),
      newUsers: Math.round(d.newUsers * s),
      returningUsers: Math.round(d.returningUsers * s),
    };
  };
  const cache = new Map<string, DemoDay | undefined>();
  const day = (date: string) => {
    if (!cache.has(date)) cache.set(date, patchDay(src.day(date)));
    return cache.get(date);
  };
  return {
    ...src,
    story,
    day,
    fullDay: (date) => (date < src.today ? day(date) : src.fullDay(date)),
    campaignDay: (id, date) => (date < src.today ? p.camps.get(keyOf(id, date)) ?? src.campaignDay(id, date) : src.campaignDay(id, date)),
  };
}

// ---- what the detectors read ------------------------------------------------------

/** The burned-out campaign's ad sets as ads_adset_daily would hold them. */
export function storyAdsets(src: DemoSource, lang: "pl" | "en" = "pl"): AdsetSeries[] {
  const b = src.story?.burnout;
  if (!b) return [];
  const c = src.campaigns.find((x) => x.id === b.campaignId);
  const campaignName = c ? (lang === "en" ? c.nameEn : c.namePl) : null;
  return b.adsets.map((s) => ({
    adsetId: s.id,
    adsetName: s.name[lang === "en" ? 1 : 0],
    campaignId: b.campaignId,
    campaignName,
    days: s.days,
  }));
}

/** Yesterday's site outage as the site guard would have recorded it. */
export function storyOutages(src: DemoSource): Outage[] {
  const o = src.story?.outage;
  if (!o) return [];
  return [{ kind: "site", start: warsawInstant(o.date, o.startMin), end: warsawInstant(o.date, o.endMin) }];
}

/** Meta's daily frequency behind the account (the burned-out ad sets' own reach where they run). */
const META_FREQUENCY = 1.55;

/**
 * "Dlaczego spadło?" input from the demo's days: the account totals the
 * streaks read, each campaign's spend, Meta's reach, the outage, the share
 * of visits the ads bring. `lang` picks the campaign names the card quotes.
 */
export function storyDiagnoseInput(src: DemoSource, lang: "pl" | "en" = "pl"): DiagnoseInput {
  const today = src.today;
  const from = addDays(today, -35);
  const days: Record<string, DiagDay> = {};
  const series: Record<string, { name: string; spend: Record<string, number> }> = {};
  const adsets = src.story?.burnout;
  for (let d = from; d < today; d = addDays(d, 1)) {
    const v = src.day(d);
    if (!v) continue;
    let reach = 0;
    let freqImpressions = 0;
    for (const c of src.campaigns) {
      const a = src.campaignDay(c.id, d);
      if (!a) continue;
      if (a.spend > 0) {
        const s = (series[`${c.provider}:${c.id}`] ??= { name: lang === "en" ? c.nameEn : c.namePl, spend: {} });
        s.spend[d] = a.spend;
      }
      if (c.provider !== "meta_ads" || a.impressions <= 0) continue;
      freqImpressions += a.impressions;
      const own = adsets && adsets.campaignId === c.id ? adsets.adsets.map((s) => s.days[d]).filter(Boolean) : [];
      reach += own.length
        ? own.reduce((sum, x) => sum + (x!.reach ?? 0), 0)
        : a.impressions / (META_FREQUENCY * wobble(`demo-story:reach:${c.id}:${d}`, 0.04));
    }
    days[d] = {
      spend: v.spend,
      impressions: v.impressions,
      clicks: v.clicks,
      sessions: v.hasSite ? v.sessions : null,
      orders: v.hasSales ? v.orders : null,
      sales: v.hasSales ? v.revenue : null,
      ...(freqImpressions > 0 && reach > 0 ? { freqImpressions, reach: Math.round(reach) } : {}),
    };
  }
  const paid = src.channels
    .filter((c) => c.channel === "meta" || c.channel === "google_ads" || c.channel === "tiktok")
    .reduce((a, c) => a + c.sessionsShare, 0);
  return {
    today,
    shop: true,
    days,
    campaigns: series,
    outages: storyOutages(src),
    utcOffsetMin: warsawOffsetOn(today),
    paidShare: paid > 0 && paid < 0.95 ? paid : null,
    salesSource: "shop",
    incomplete: {},
    // The demo's site guard and data-flow guards watch every day.
    watched: { site: true, flow: true },
  };
}

// ---- "Co nowego od Twojej ostatniej wizyty" ----------------------------------------

/** A closed alert the shop had at the last visit (a weaker CTR in retargeting). */
export const CLOSED_SINCE_VISIT = "demo-closed-retargeting-ctr";

/**
 * The attention alerts the demo pretends were already up at the last visit:
 * runs (streaks, cost spikes, burned-out creatives) that had started two
 * days before it, the 3-day checks - and one that has closed since.
 * Same-day incidents and runs that began later are new.
 */
export function alertsAtVisit(
  src: DemoSource,
  alerts: ReadonlyArray<{ id: string; intraday?: unknown; streak?: { start: string } }>
): string[] {
  const visit = src.story?.visit.date ?? addDays(src.today, -3);
  const seen = alerts
    .filter((a) => !a.intraday && (!a.streak || a.streak.start <= addDays(visit, -2)))
    .map((a) => a.id);
  return [...seen, CLOSED_SINCE_VISIT];
}

/** The recap's input: three days ago in the evening until now. */
export function storyRecapInput(
  src: DemoSource,
  args: {
    nowMs: number;
    records: readonly RecordLike[] | null;
    /** alertSnapshot(alertsAtVisit(...)) - the caller hashes it. */
    snapshot: string | null;
    alerts: ReadonlyArray<{ id: string; title: string }> | null;
  }
): RecapInput {
  const visit = src.story?.visit ?? { date: addDays(src.today, -3), minute: 19 * 60 + 40 };
  const days: RecapDay[] = [];
  for (let d = visit.date; d <= src.today; d = addDays(d, 1)) {
    const v = src.day(d);
    if (!v) continue;
    days.push({ date: d, spend: v.spend, clicks: v.clicks, sessions: v.sessions, orders: v.orders, revenue: v.revenue });
  }
  return {
    fromMs: warsawInstant(visit.date, visit.minute),
    nowMs: args.nowMs,
    ecommerce: true,
    days,
    records: args.records,
    snapshot: args.snapshot,
    alerts: args.alerts,
  };
}

// ---- "Audyt mierzenia" ------------------------------------------------------------

/** The fictional shop's address (a reserved .example domain: never a real site). */
export const DEMO_WEBSITE = "https://www.mediaspec.example";

/**
 * What the homepage would show: GA4 through GTM, the Meta pixel, a cookie
 * banner with Google's consent mode in its old version (one thing to fix).
 * Obviously made-up IDs.
 */
export const DEMO_TAG_SCAN: TagScan = {
  ga4Ids: ["G-MSDEMO2026"],
  adsIds: ["AW-100000000"],
  googleTagIds: [],
  uaIds: [],
  gtagJs: true,
  gtmIds: ["GTM-MSDEMO1"],
  firstPartyTagging: false,
  metaPixel: true,
  metaPixelIds: ["100000000000000"],
  consentDefault: true,
  consentV2: false,
  cmps: ["Cookiebot"],
  blockedUntilConsent: { google: false, meta: false },
  platform: "WooCommerce",
  webPixels: false,
  botWall: false,
  clientRendered: false,
};

/** GA4's share of the shop's orders it records (the rest: blockers, a payment return path). */
const GA4_SEES = 0.83;
/** Ad platforms never claim more than this share of the shop's orders here. */
const AD_CLAIM_CAP = 0.9;

/**
 * The audit as run yesterday morning (before the outage): 14 full days of
 * the demo's own numbers, GA4 missing about a sixth of the orders. Never
 * fetches anything - the page shows assessTracking(this).
 */
export function storyAuditInput(src: DemoSource): AuditInput {
  const checkedOn = addDays(src.today, -1);
  const window = { from: addDays(checkedOn, -14), to: addDays(checkedOn, -1) };
  const sessionsByDay: Record<string, number> = {};
  const ga4Purchases: Record<string, number> = {};
  const metaPurchases: Record<string, number> = {};
  const googlePurchases: Record<string, number> = {};
  const ordersByDay: Record<string, number> = {};
  let metaSpend = 0;
  let metaClicks = 0;
  let googleSpend = 0;
  let googleClicks = 0;
  for (let d = window.from; d <= checkedOn; d = addDays(d, 1)) {
    const v = src.day(d);
    if (!v) continue;
    // Checked at 08:40: the check day's visits so far.
    if (v.hasSite) sessionsByDay[d] = d === checkedOn ? Math.round(v.sessions * 0.12) : v.sessions;
    if (d > window.to) continue;
    if (v.hasSales) {
      ordersByDay[d] = v.orders;
      ga4Purchases[d] = Math.round(v.orders * GA4_SEES * wobble(`demo-story:ga4p:${d}`, 0.06));
      metaPurchases[d] = Math.min(v.meta.conversions, Math.floor(v.orders * AD_CLAIM_CAP));
      googlePurchases[d] = Math.min(v.google.conversions, Math.floor(v.orders * AD_CLAIM_CAP));
    }
    metaSpend += v.meta.spend;
    metaClicks += v.meta.clicks;
    googleSpend += v.google.spend;
    googleClicks += v.google.clicks;
  }
  const purchases = Object.values(ga4Purchases).reduce((a, n) => a + n, 0);
  const sessions = Object.entries(sessionsByDay).reduce((a, [d, n]) => (d <= window.to ? a + n : a), 0);
  return {
    now: new Date(warsawInstant(checkedOn, 8 * 60 + 40)).toISOString(),
    today: checkedOn,
    shop: true,
    window,
    site: { kind: "ok", url: DEMO_WEBSITE, finalUrl: DEMO_WEBSITE, truncated: false, scan: DEMO_TAG_SCAN },
    ga4: { connected: true, sessionsByDay, purchasesByDay: ga4Purchases },
    keyEvents: {
      kind: "ok",
      events: [
        { name: "page_view", count: Math.round(sessions * 3.1), keyEvents: 0 },
        { name: "view_item", count: Math.round(sessions * 1.4), keyEvents: 0 },
        { name: "add_to_cart", count: Math.round(sessions * 0.062), keyEvents: 0 },
        { name: "begin_checkout", count: Math.round(sessions * 0.024), keyEvents: Math.round(sessions * 0.024) },
        { name: "purchase", count: purchases, keyEvents: purchases },
      ],
    },
    meta: { connected: true, spend: metaSpend, clicks: metaClicks, purchasesByDay: metaPurchases },
    google: { connected: true, spend: googleSpend, clicks: googleClicks, purchasesByDay: googlePurchases, purchaseLabelled: true },
    shopOrders: { feed: "ok", ordersByDay },
  };
}

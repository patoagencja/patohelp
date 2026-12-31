// "Gdzie przepalamy budżet" on the Reklamy page: campaigns (and, where ad
// set data covers the period, ad sets) that took a meaningful share of the
// period's budget at a clearly worse unit cost than the rest of their
// platform, each with one plain Polish line on what to do, plus a cautious
// "przenieś ok. X zł dziennie z A do B" where the numbers carry it.
//
// What "efficiency" means depends on the client:
// - shops: cost per conversion as the ad platform counts it (spend /
//   conversions). The page has no per-campaign orders or revenue, so ROAS
//   is not available here;
// - engagement clients: cost per click only (CTR picks the wording). They
//   never see conversions, revenue or ROAS - not even in a sentence.
//
// Comparisons stay inside one platform: Meta and Google clicks and
// conversions are counted differently (link clicks vs ad clicks, view-through
// vs click attribution), so a Google search click is not "worse" than a Meta
// click just for costing more. A campaign is compared with the REST of its
// platform (not an average that includes itself): a campaign holding 70% of
// the spend would otherwise pull the average towards itself and could never
// look worse than it. Ad sets are compared with the other ad sets of their
// own campaign (same objective, same budget pool).
//
// Import-free and pure: the page feeds plain numbers and renders the result;
// the unit tests run it under Node's type stripping. Money is grosze.

export type WasteClientKind = "engagement" | "ecommerce";

export type WasteLevel = "campaign" | "adset";

/** One campaign or ad set over the selected period. */
export interface WasteUnit {
  id: string;
  level: WasteLevel;
  /** Ad platform key, e.g. "meta_ads" - comparisons never cross it. */
  channel: string;
  name: string;
  /** Own id for a campaign, the parent's for an ad set. */
  campaignId: string;
  campaignName: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  /** Still spending at the end of the period (money is burning now). */
  active: boolean;
  /**
   * Healthy enough to take more money: running, no saturation or quality
   * warning (frequency, click rate, cost spikes). Only read for campaigns.
   */
  canGrow: boolean;
  /** Average daily spend over the period's last finished days. Campaigns only. */
  dailySpend: number;
}

export interface WasteInput {
  kind: WasteClientKind;
  /** Every platform's spend in the period: the budget a share is taken of. */
  totalSpend: number;
  campaigns: WasteUnit[];
  /**
   * Ad sets of campaigns whose ad set rows add up to the campaign's own spend
   * (the caller checks coverage); empty when there is no such data.
   */
  adsets: WasteUnit[];
  /**
   * The period reaches yesterday or today. Only then is a "przenieś ... dziennie"
   * about budgets that run now.
   */
  current: boolean;
}

export interface WasteMove {
  toId: string;
  toName: string;
  /** Rounded down to a sensible step, grosze, at least MIN_MOVE. */
  dailyAmount: number;
  /** The receiving campaign's unit cost (grosze). */
  toCost: number;
  /** dailyAmount as a share of the receiver's daily spend (0..1). */
  toIncrease: number;
  /** "Przenieś ok. 40 zł dziennie z kampanii „A” do „B” - ..." */
  text: string;
}

export interface WasteEntry {
  key: string;
  level: WasteLevel;
  channel: string;
  name: string;
  campaignName: string;
  spend: number;
  /** Of the period's whole budget (0..1). */
  share: number;
  metric: "cpc" | "cpa";
  /** Clicks (cpc) or conversions (cpa) the money bought. */
  units: number;
  /** Own unit cost; null when it bought none. */
  cost: number | null;
  /** The comparison group's unit cost. */
  baseline: number;
  /** cost / baseline; null when it bought none. */
  ratio: number | null;
  /** Units the same money would have bought at the baseline cost. */
  expected: number;
  /** Money over what the same units cost elsewhere: spend - units × baseline. */
  excess: number;
  comparedWith: "channel" | "campaign";
  /** The numbers, in one sentence. */
  fact: string;
  /** What to do, in one sentence. */
  action: string;
  move: WasteMove | null;
}

export interface WasteResult {
  /**
   * insufficient: nothing big enough or with enough data to judge (the page
   * shows nothing); clean: judged, nothing stands out; found: entries below.
   */
  status: "insufficient" | "clean" | "found";
  entries: WasteEntry[];
  metric: "cpc" | "cpa";
  /** Sum of the entries' spend. */
  spend: number;
  /** Sum of the entries' units short of the baseline (expected - units). */
  missingUnits: number;
  /** One or two sentences above the list ("" unless found). */
  summary: string;
}

/**
 * Every threshold in one place (the page's ⓘ reads them from here).
 * Unit counts are clicks for engagement clients and conversions for shops.
 */
export const WASTE_THRESHOLDS = {
  /** Share of the period's whole ad budget before anything is judged. */
  minShare: 0.05,
  /** And at least this much money in the period (200 zł). */
  minSpend: 20_000,
  /** "Clearly worse": the unit cost at least this many times the comparison's. */
  worseRatio: 1.5,
  /**
   * And the shortfall must clear noise: expected - actual >= z × √expected
   * (Poisson). Clicks clear it easily; it is what stops a 4-vs-8 conversions
   * call.
   */
  z: 2,
  /** The money must have bought at least this many units at the comparison cost. */
  minExpected: { engagement: 100, ecommerce: 10 },
  /** The comparison group (rest of platform / other ad sets) needs this many units. */
  minRestUnits: { engagement: 200, ecommerce: 20 },
  /**
   * Engagement: judge cost per click only between like inventory - a unit
   * whose impressions cost (CPM) falls outside this band around the rest's is
   * left alone. Under it: cheap impressions with few clicks is how reach and
   * video buys look (pricey per click by design). Over it: search next to
   * display or feed, where a click simply costs more and means more.
   */
  cpmBand: { min: 0.75, max: 2.5 },
  /** A click rate at or under this share of the rest's counts as weak (wording only). */
  weakRate: 0.7,
  /** At most this many entries, biggest excess first. */
  maxEntries: 5,
  /** Reallocation: move at most this share of A's daily spend... */
  moveShareOfSource: 0.25,
  /** ...and add at most this share to B's daily spend (raise budgets 20-30% at a time). */
  maxIncreaseOfTarget: 0.3,
  /** B's unit cost at most this share of its platform's average... */
  targetRatio: 0.8,
  /** ...on at least as many units as a comparison group needs. */
  minTargetUnits: { engagement: 200, ecommerce: 20 },
  /** No suggestion under 10 zł a day: too small to be worth an edit. */
  minMove: 1_000,
} as const;

const T = WASTE_THRESHOLDS;

// Campaigns bought for reach, video views or interactions are expensive per
// click by design; their objective is read from the name because the synced
// rows carry none. They are left out of the judgement AND of the averages (a
// reach campaign's high cost per click would flatter everything else).
const NON_CLICK_OBJECTIVE =
  /zasi[eę]g|\breach\b|awareness|[sś]wiadomo[sś][cć]|wizerunk|brand ?lift|wideo|video|youtube|\byt\b|thru ?play|wy[sś]wietle[nń]|\bviews?\b|\bcpv\b|\bcpm\b|interakcj|engagement|polubie|\blikes?\b|obserwuj|followers?/i;

/** True for names that say the campaign isn't bought for clicks or sales. */
export function isNonClickObjective(name: string): boolean {
  return NON_CLICK_OBJECTIVE.test(name);
}

// Brand campaigns look cheapest because people already search for the
// brand, and demand caps them: next to one, every prospecting campaign
// looks wasteful, and more money there rarely buys more. Left out like the
// reach campaigns: not judged, not in the averages, never a target.
const BRAND_CAMPAIGN = /\bbrand(?!\s?lift)|\bmarka\b|\bmarki\b|brandow|\bbranded\b/i;

/** True for names of brand (own-name) campaigns. */
export function isBrandCampaign(name: string): boolean {
  return BRAND_CAMPAIGN.test(name);
}

/** Bought for clicks or sales, and not on the brand's own name. */
const isComparable = (name: string) => !isNonClickObjective(name) && !isBrandCampaign(name);

const CHANNEL_LABEL: Record<string, string> = {
  meta_ads: "Meta",
  google_ads: "Google",
  tiktok_ads: "TikTok",
};
const channelLabel = (channel: string) => CHANNEL_LABEL[channel] ?? channel;

// ---------------------------------------------------------------- formatting
// Same output as lib/utils (non-breaking spaces in thousands and before
// "zł"), duplicated because this file must stay import-free.

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

/** Whole złoty: "1 240 zł". */
export function formatZl(grosze: number): string {
  const r = Math.round(grosze / 100);
  return `${r < 0 ? "-" : ""}${group(String(Math.abs(r)))}\u00a0zł`;
}

/** A unit price: grosze kept under 10 zł ("2,45 zł"), whole złoty above ("84 zł"). */
export function formatPrice(grosze: number): string {
  if (grosze >= 1_000) return formatZl(grosze);
  const minor = Math.round(grosze);
  return `${Math.floor(minor / 100)},${String(minor % 100).padStart(2, "0")}\u00a0zł`;
}

/** "2,4×" (one decimal), "12×" from ten up. */
function formatRatio(r: number): string {
  if (r >= 10) return `${Math.round(r)}×`;
  return `${(Math.floor(r * 10) / 10).toFixed(1).replace(".", ",")}×`;
}

function formatRate(percent: number): string {
  return `${percent.toFixed(2).replace(".", ",")}%`;
}

/** Polish plural: 1 / 2-4 (not 12-14) / the rest. */
function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const m10 = n % 10;
  const m100 = n % 100;
  return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}

/**
 * A daily amount rounded DOWN to a step people would type into an ad
 * manager: 5 zł under 100 zł, 10 zł under 500 zł, 50 zł under 2 000 zł,
 * 100 zł above. Down, never up: the suggestion is a cautious first step.
 */
export function roundDailyAmount(grosze: number): number {
  if (!(grosze > 0)) return 0;
  const zl = grosze / 100;
  const step = zl < 100 ? 5 : zl < 500 ? 10 : zl < 2_000 ? 50 : 100;
  return Math.floor(zl / step) * step * 100;
}

// ---------------------------------------------------------------- adapters

/** The fields of the dashboard's CampaignRow this needs (structural: no import). */
export interface CampaignLike {
  campaignId: string;
  provider: string;
  name: string;
  spendMinorUnits: number;
  clicks: number;
  impressions: number;
  conversions: number;
  status: "active" | "attention" | "critical" | "off";
  /** Daily spend over the period's last 7 days, oldest first. */
  spark: number[];
}

/** One ad set / ad group summed over the period (ads_adset_daily). */
export interface AdsetTotals {
  provider: string;
  campaignId: string;
  adsetId: string;
  adsetName: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  /** Spend over the period's last 3 days. */
  recentSpend: number;
}

/** Ad set rows must add up to the campaign's own spend within this margin. */
export const ADSET_COVERAGE = 0.1;
/** "Still spending": any spend over the period's last this-many days. */
const ACTIVE_DAYS = 3;

/**
 * Campaign rows as analysis units. Daily spend is the mean of the spark's
 * finished days - today's partial day would understate it - so it reflects
 * the budget the campaign runs on now, not the whole period's average.
 * `periodDays`: the spark is the last 7 days up to the period's end, and in
 * a shorter period ("Ten miesiąc" on the 3rd) its days before the period
 * are zero-filled, not real zero spend - only the period's own days count.
 */
export function campaignUnits(rows: CampaignLike[], opts: { endIsToday: boolean; periodDays?: number }): WasteUnit[] {
  return rows.map((c) => {
    const inPeriod =
      opts.periodDays !== undefined && opts.periodDays < c.spark.length
        ? c.spark.slice(c.spark.length - Math.max(0, opts.periodDays))
        : c.spark;
    const finished = opts.endIsToday ? inPeriod.slice(0, -1) : inPeriod;
    const dailySpend = finished.length ? finished.reduce((a, b) => a + b, 0) / finished.length : 0;
    return {
      id: c.campaignId,
      level: "campaign",
      channel: c.provider,
      name: c.name,
      campaignId: c.campaignId,
      campaignName: c.name,
      spend: c.spendMinorUnits,
      impressions: c.impressions,
      clicks: c.clicks,
      conversions: c.conversions,
      active: c.spark.slice(-ACTIVE_DAYS).some((v) => v > 0),
      // "attention"/"critical" already mean saturation (frequency), a weak
      // click rate, a cost spike or no delivery: no place for more money.
      canGrow: c.status === "active",
      dailySpend,
    };
  });
}

/**
 * Campaigns whose ad sets are worth reading: an ad set can only reach the
 * minimum share of the budget inside a campaign that does.
 */
export function adsetCandidates(rows: CampaignLike[], totalSpend: number): CampaignLike[] {
  if (totalSpend <= 0) return [];
  return rows.filter(
    (c) =>
      c.spendMinorUnits >= T.minSpend &&
      c.spendMinorUnits / totalSpend >= T.minShare &&
      isComparable(c.name)
  );
}

/**
 * Ad sets as analysis units, only for campaigns whose ad set rows cover the
 * period (they sum to the campaign's spend within ADSET_COVERAGE): ad set
 * history is shorter than campaign history and a big account's sync can stop
 * part-way, and a half-covered campaign would compare half its ad sets.
 */
export function adsetUnits(rows: AdsetTotals[], campaigns: CampaignLike[]): WasteUnit[] {
  const byCampaign = new Map<string, AdsetTotals[]>();
  for (const r of rows) {
    const key = `${r.provider}:${r.campaignId}`;
    const list = byCampaign.get(key) ?? [];
    list.push(r);
    byCampaign.set(key, list);
  }
  const out: WasteUnit[] = [];
  for (const c of campaigns) {
    const sets = byCampaign.get(`${c.provider}:${c.campaignId}`);
    if (!sets?.length || c.spendMinorUnits <= 0) continue;
    const covered = sets.reduce((s, a) => s + a.spend, 0);
    if (Math.abs(covered - c.spendMinorUnits) > ADSET_COVERAGE * c.spendMinorUnits) continue;
    for (const a of sets) {
      out.push({
        id: a.adsetId,
        level: "adset",
        channel: a.provider,
        name: a.adsetName,
        campaignId: c.campaignId,
        campaignName: c.name,
        spend: a.spend,
        impressions: a.impressions,
        clicks: a.clicks,
        conversions: a.conversions,
        active: a.recentSpend > 0,
        canGrow: false,
        dailySpend: 0,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- analysis

interface Group {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

const sumOf = (units: WasteUnit[]): Group =>
  units.reduce(
    (g, u) => ({
      spend: g.spend + u.spend,
      impressions: g.impressions + u.impressions,
      clicks: g.clicks + u.clicks,
      conversions: g.conversions + u.conversions,
    }),
    { spend: 0, impressions: 0, clicks: 0, conversions: 0 }
  );

interface Judged {
  unit: WasteUnit;
  rest: Group;
  baseline: number;
  units: number;
  expected: number;
}

/**
 * Null when the unit is too small to judge; otherwise whether it is clearly
 * worse than `rest` (the comparison group, without the unit itself).
 */
function judge(
  unit: WasteUnit,
  rest: Group,
  kind: WasteClientKind,
  totalSpend: number
): { evaluated: boolean; worse: Judged | null } {
  const none = { evaluated: false, worse: null };
  if (!unit.active || unit.spend <= 0) return none;
  if (unit.spend < T.minSpend || totalSpend <= 0 || unit.spend / totalSpend < T.minShare) return none;

  const restUnits = kind === "ecommerce" ? rest.conversions : rest.clicks;
  if (restUnits < T.minRestUnits[kind] || rest.spend <= 0) return none;
  const baseline = rest.spend / restUnits;
  const units = kind === "ecommerce" ? unit.conversions : unit.clicks;
  const expected = unit.spend / baseline;
  if (expected < T.minExpected[kind]) return none;

  if (kind === "engagement" && unit.impressions > 0 && rest.impressions > 0) {
    const cpm = unit.spend / unit.impressions;
    const restCpm = rest.spend / rest.impressions;
    // Another kind of inventory: judged neither way.
    if (cpm < T.cpmBand.min * restCpm || cpm > T.cpmBand.max * restCpm) return none;
  }

  const clearlyWorse =
    units * T.worseRatio <= expected && expected - units >= T.z * Math.sqrt(expected);
  return { evaluated: true, worse: clearlyWorse ? { unit, rest, baseline, units, expected } : null };
}

const rateOf = (clicks: number, impressions: number) => (impressions > 0 ? (clicks / impressions) * 100 : null);

function describe(j: Judged, kind: WasteClientKind, totalSpend: number): WasteEntry {
  const { unit, rest, baseline, units, expected } = j;
  const cost = units > 0 ? unit.spend / units : null;
  const ratio = cost != null ? cost / baseline : null;
  const isAdset = unit.level === "adset";
  const label = channelLabel(unit.channel);
  const metaSet = unit.channel === "meta_ads";
  const restPlace = isAdset
    ? `w pozostałych ${metaSet ? "zestawach" : "grupach reklam"} tej kampanii`
    : `w pozostałych kampaniach ${label}`;

  // Under one unit (none, or a fractional Google conversion) a price per
  // unit is meaningless: say what the money would have bought instead.
  const shouldHave = `a przy średnim koszcie ${restPlace} (${formatPrice(baseline)}) byłoby ich ok. ${group(String(Math.round(expected)))}`;
  let fact: string;
  if (cost != null && ratio != null && units >= 1) {
    const what = kind === "engagement" ? "Kliknięcie" : "Jedna konwersja";
    fact = `${what} kosztuje tu ${formatPrice(cost)}, a ${restPlace} średnio ${formatPrice(baseline)} (${formatRatio(ratio)} więcej).`;
  } else {
    const without =
      kind === "engagement"
        ? units > 0
          ? "prawie bez kliknięć"
          : "bez żadnego kliknięcia"
        : units > 0
          ? "prawie bez konwersji"
          : "bez żadnej konwersji";
    fact = `Wydano tu ${formatZl(unit.spend)} ${without}, ${shouldHave}.`;
  }

  const ctr = rateOf(unit.clicks, unit.impressions);
  const restCtr = rateOf(rest.clicks, rest.impressions);
  const weakCtr = ctr != null && restCtr != null && restCtr > 0 && ctr <= T.weakRate * restCtr;
  const cvr = unit.clicks > 0 ? unit.conversions / unit.clicks : null;
  const restCvr = rest.clicks > 0 ? rest.conversions / rest.clicks : null;
  const weakCvr = cvr != null && restCvr != null && restCvr > 0 && cvr <= T.weakRate * restCvr;

  let action: string;
  if (isAdset) {
    const sells = kind === "ecommerce" ? "sprzedają" : "przyprowadzają ruch";
    action = metaSet
      ? `Wymień w nim reklamy albo go wyłącz - pozostałe zestawy tej kampanii ${sells} taniej.`
      : `Przejrzyj słowa kluczowe i reklamy tej grupy albo ją wstrzymaj - pozostałe grupy tej kampanii ${sells} taniej.`;
  } else if (kind === "ecommerce" && weakCvr) {
    action = `Ludzie klikają, ale ${units > 0 ? "rzadko" : "nie"} kupują. Sprawdź stronę, na którą prowadzą reklamy, ceny i dostępność produktów albo zmniejsz budżet.`;
  } else if (weakCtr && ctr != null && restCtr != null) {
    action = `Reklamy słabo przyciągają uwagę (klikalność ${formatRate(ctr)}, średnio ${formatRate(restCtr)}). Wymień kreacje${kind === "engagement" ? " albo zawęź grupę odbiorców" : ""}, zanim dołożysz pieniędzy.`;
  } else if (kind === "engagement") {
    action = "Klikalność jest w porządku, więc drogie są same wyświetlenia. Sprawdź grupę odbiorców i stawki albo zmniejsz budżet tej kampanii.";
  } else {
    action = "Kliknięcia są tu drogie. Sprawdź grupę odbiorców i stawki albo zmniejsz budżet tej kampanii.";
  }

  return {
    key: `${unit.level}:${unit.channel}:${unit.id}`,
    level: unit.level,
    channel: unit.channel,
    name: unit.name,
    campaignName: unit.campaignName,
    spend: unit.spend,
    share: totalSpend > 0 ? unit.spend / totalSpend : 0,
    metric: kind === "ecommerce" ? "cpa" : "cpc",
    units,
    cost,
    baseline,
    ratio,
    expected,
    excess: Math.max(0, unit.spend - units * baseline),
    comparedWith: isAdset ? "campaign" : "channel",
    fact,
    action,
    move: null,
  };
}

const unitsOf = (u: WasteUnit | Group, kind: WasteClientKind) =>
  kind === "ecommerce" ? u.conversions : u.clicks;

/**
 * "Przenieś ok. X zł dziennie z A do B" for the campaign entries, biggest
 * excess first. B: same platform, running and healthy, proven on enough
 * units, clearly cheaper than its platform's average, not itself on the
 * list (brand campaigns never reach the pools). Each B takes at most maxIncreaseOfTarget of its daily spend in total,
 * however many entries point at it.
 */
function planMoves(entries: WasteEntry[], input: WasteInput, pools: Map<string, WasteUnit[]>): void {
  const { kind } = input;
  const flagged = new Set(entries.map((e) => e.key));
  const room = new Map<string, number>();

  for (const entry of entries) {
    if (entry.level !== "campaign") continue;
    const pool = pools.get(entry.channel) ?? [];
    const from = pool.find((u) => `campaign:${u.channel}:${u.id}` === entry.key);
    if (!from || from.dailySpend <= 0) continue;

    const all = sumOf(pool);
    const allUnits = unitsOf(all, kind);
    if (allUnits <= 0) continue;
    const average = all.spend / allUnits;

    const targets = pool
      .filter((u) => {
        if (u === from || flagged.has(`campaign:${u.channel}:${u.id}`)) return false;
        if (!u.active || !u.canGrow || u.dailySpend <= 0) return false;
        const n = unitsOf(u, kind);
        return n >= T.minTargetUnits[kind] && u.spend / n <= T.targetRatio * average;
      })
      .sort((a, b) => a.spend / unitsOf(a, kind) - b.spend / unitsOf(b, kind));

    for (const to of targets) {
      const toKey = `campaign:${to.channel}:${to.id}`;
      const left = room.get(toKey) ?? T.maxIncreaseOfTarget * to.dailySpend;
      const amount = roundDailyAmount(Math.min(T.moveShareOfSource * from.dailySpend, left));
      if (amount < T.minMove) continue;
      room.set(toKey, left - amount);
      const toCost = to.spend / unitsOf(to, kind);
      const what = kind === "ecommerce" ? "konwersja" : "kliknięcie";
      entry.move = {
        toId: to.id,
        toName: to.name,
        dailyAmount: amount,
        toCost,
        toIncrease: amount / to.dailySpend,
        text: `Przenieś ok. ${formatZl(amount)} dziennie z kampanii „${from.name}” do „${to.name}” - tam ${what} kosztuje średnio ${formatPrice(toCost)}.`,
      };
      break;
    }
  }
}

export function analyzeBudgetWaste(input: WasteInput): WasteResult {
  const { kind, totalSpend } = input;
  const metric = kind === "ecommerce" ? "cpa" : "cpc";
  const judgeable = (u: WasteUnit) => u.spend > 0 && isComparable(u.name) && isComparable(u.campaignName);

  // Campaigns, each against the rest of its platform.
  const pools = new Map<string, WasteUnit[]>();
  for (const c of input.campaigns) {
    if (!judgeable(c)) continue;
    const list = pools.get(c.channel) ?? [];
    list.push(c);
    pools.set(c.channel, list);
  }

  let evaluated = 0;
  const found: Judged[] = [];
  const flaggedCampaigns = new Set<string>();
  for (const pool of Array.from(pools.values())) {
    const all = sumOf(pool);
    for (const c of pool) {
      const self = sumOf([c]);
      const rest: Group = {
        spend: all.spend - self.spend,
        impressions: all.impressions - self.impressions,
        clicks: all.clicks - self.clicks,
        conversions: all.conversions - self.conversions,
      };
      const r = judge(c, rest, kind, totalSpend);
      if (r.evaluated) evaluated++;
      if (r.worse) {
        found.push(r.worse);
        flaggedCampaigns.add(`${c.channel}:${c.campaignId}`);
      }
    }
  }

  // Ad sets, each against the other ad sets of its campaign - only inside
  // campaigns that are not on the list already (same money, said once).
  const siblings = new Map<string, WasteUnit[]>();
  for (const a of input.adsets) {
    if (!judgeable(a)) continue;
    const key = `${a.channel}:${a.campaignId}`;
    if (flaggedCampaigns.has(key)) continue;
    const list = siblings.get(key) ?? [];
    list.push(a);
    siblings.set(key, list);
  }
  for (const set of Array.from(siblings.values())) {
    if (set.length < 2) continue;
    const all = sumOf(set);
    for (const a of set) {
      const self = sumOf([a]);
      const rest: Group = {
        spend: all.spend - self.spend,
        impressions: all.impressions - self.impressions,
        clicks: all.clicks - self.clicks,
        conversions: all.conversions - self.conversions,
      };
      const r = judge(a, rest, kind, totalSpend);
      if (r.evaluated) evaluated++;
      if (r.worse) found.push(r.worse);
    }
  }

  const entries = found
    .map((j) => describe(j, kind, totalSpend))
    .sort((a, b) => b.excess - a.excess || b.spend - a.spend)
    .slice(0, T.maxEntries);

  if (entries.length === 0) {
    return {
      status: evaluated > 0 ? "clean" : "insufficient",
      entries,
      metric,
      spend: 0,
      missingUnits: 0,
      summary: "",
    };
  }

  if (input.current) planMoves(entries, input, pools);

  const spend = entries.reduce((s, e) => s + e.spend, 0);
  const missingUnits = entries.reduce((s, e) => s + Math.max(0, e.expected - e.units), 0);
  const missing = Math.round(missingUnits);
  const unitWord =
    kind === "ecommerce"
      ? plural(missing, "konwersję", "konwersje", "konwersji")
      : plural(missing, "kliknięcie", "kliknięcia", "kliknięć");
  const summary =
    `${formatZl(spend)} wydanych przy wyraźnie ${kind === "ecommerce" ? "droższej konwersji" : "droższym kliknięciu"} niż średnio.` +
    (missing >= 1
      ? ` Gdyby te pieniądze pracowały jak reszta budżetu, dałyby ok. ${group(String(missing))} ${unitWord} więcej.`
      : "");

  return { status: "found", entries, metric, spend, missingUnits, summary };
}

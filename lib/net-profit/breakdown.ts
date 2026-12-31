// "Zysk netto", step 2: where the profit comes from - per product and per
// campaign - and the one line the weekly e-mail carries.
//
// Pure, and import-free at run time on purpose: lib/net-profit/
// breakdown.test.ts runs this file directly under `node --test` with type
// stripping, which can't resolve the "@/..." alias or extension-less
// relative imports (the `import type` lines below are erased before the
// file runs). Money is grosze (integers); percentages are plain numbers
// (23 = 23%).
//
// Shops only. Engagement clients never see sales or profit: every entry
// point that can be reached outside the shops-only Wynik page takes `shop`
// and returns null without it.

import type { NetProfitSettings, ProfitTotals } from "./calc";
import type { MarginVia, ProductMix } from "./margins";

type Rates = NetProfitSettings & { marginPct: number };

const NBSP = "\u00a0";

/** "12 400" with non-breaking spaces (pl-PL leaves 4 digits ungrouped). */
function group(n: number): string {
  return String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

/** Whole złoty from grosze, "−" for a loss: "12 400 zł", "−1 200 zł". */
export function plnSigned(minor: number): string {
  const r = Math.round(minor / 100);
  return `${r < 0 ? "−" : ""}${group(r)}${NBSP}zł`;
}

/**
 * Whole percents that add up to 100 (largest remainder): a table whose
 * shares read 34 + 33 + 32 = 99% looks like a mistake.
 */
export function roundedShares(values: readonly number[]): number[] {
  const total = values.reduce((a, v) => a + Math.max(0, v), 0);
  if (total <= 0) return values.map(() => 0);
  const pcts = values.map((v) => (Math.max(0, v) / total) * 100);
  const parts = pcts.map(Math.floor);
  let left = 100 - parts.reduce((a, b) => a + b, 0);
  const order = pcts.map((p, i) => ({ i, rem: p - Math.floor(p) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) parts[order[k].i] += 1;
  return parts;
}

// ------------------------------------------------------------- products

export interface ProductProfitRow {
  key: string;
  name: string;
  /** "product": one product with its file margin; "more": the file's other products; "default": everything on the default margin. */
  kind: "product" | "more" | "default";
  via: MarginVia | null;
  /** Products in the row (1 for a product; 0 for a default row made only of days without a split). */
  count: number;
  /** Gross revenue (grosze). */
  revenue: number;
  /** The margin used, %; a grouped row shows its blended margin. */
  marginPct: number;
  /** Gross profit on the goods: revenue without VAT x margin (grosze). */
  profit: number;
  /** Whole-percent share of the table's profit; the rows add up to 100. */
  sharePct: number;
}

export interface ProductProfitTable {
  rows: ProductProfitRow[];
  total: { revenue: number; profit: number; marginPct: number | null };
  /** What the default row holds: products the file lacks, and revenue of days sent without a product split. */
  unmatchedCount: number;
  unsplitRevenue: number;
}

export const DEFAULT_ROW_NAME = "pozostałe (marża domyślna)";

/**
 * The product table: the file's products by profit, the rest of them in one
 * row, and everything else - products without a margin in the file, days
 * sent without a product split - as "pozostałe (marża domyślna)". Null
 * without a product split or without a single product the file prices:
 * then every row would have the same margin and the table says nothing the
 * card doesn't. Per row: revenue / (1 + VAT) x margin, rounded to grosze;
 * the total is the rows' sum (it matches the card's revenue - VAT - goods
 * up to that rounding).
 */
export function productProfitTable(mix: ProductMix | null, rates: Rates): ProductProfitTable | null {
  if (!mix || mix.top.length === 0) return null;
  const divisor = 1 + rates.vatPct / 100;
  const profitOf = (vatIncl: number) => Math.round(vatIncl / divisor);
  const rows: Omit<ProductProfitRow, "sharePct">[] = mix.top.map((p) => ({
    key: `p:${p.name}`,
    name: p.name,
    kind: "product",
    via: p.via,
    count: 1,
    revenue: p.revenue,
    marginPct: p.marginPct,
    profit: profitOf((p.revenue * p.marginPct) / 100),
  }));
  if (mix.moreRuled && mix.moreRuled.count > 0) {
    const m = mix.moreRuled;
    rows.push({
      key: "more",
      name: "inne produkty z pliku",
      kind: "more",
      via: null,
      count: m.count,
      revenue: m.revenue,
      marginPct: m.revenue > 0 ? (m.profit / m.revenue) * 100 : 0,
      profit: profitOf(m.profit),
    });
  }
  const defaultRevenue = mix.unmatched.revenue + mix.unsplit;
  if (defaultRevenue !== 0 || mix.unmatched.count > 0) {
    rows.push({
      key: "default",
      name: DEFAULT_ROW_NAME,
      kind: "default",
      via: null,
      count: mix.unmatched.count,
      revenue: defaultRevenue,
      marginPct: rates.marginPct,
      profit: profitOf((defaultRevenue * rates.marginPct) / 100),
    });
  }
  const shares = roundedShares(rows.map((r) => r.profit));
  const revenue = rows.reduce((a, r) => a + r.revenue, 0);
  const profit = rows.reduce((a, r) => a + r.profit, 0);
  const netSales = revenue / divisor;
  return {
    rows: rows.map((r, i) => ({ ...r, sharePct: shares[i] })),
    total: { revenue, profit, marginPct: netSales > 0 ? (profit / netSales) * 100 : null },
    unmatchedCount: mix.unmatched.count,
    unsplitRevenue: mix.unsplit,
  };
}

/** The default row's caption: what it holds. */
export function defaultRowNote(t: Pick<ProductProfitTable, "unmatchedCount" | "unsplitRevenue">): string {
  const parts: string[] = [];
  if (t.unmatchedCount > 0) {
    const n = t.unmatchedCount;
    const word = n === 1 ? "produkt" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "produkty" : "produktów";
    parts.push(`${n} ${word} bez marży w pliku`);
  }
  if (t.unsplitRevenue > 0) parts.push("dni bez podziału na produkty");
  return parts.join(" i ");
}

// ------------------------------------------------------------ campaigns

/** Periods shorter than this: the platforms' calendar (day of the ad contact) and the shop's (day of the order) don't line up. */
export const MIN_CAMPAIGN_DAYS = 7;
/** Longer periods would re-read months of raw campaign rows on every sync. */
export const MAX_CAMPAIGN_DAYS = 124;
/** Share of a platform's spend whose rows must carry purchase numbers for its value to count (lib/ecom/mer MIN_CLAIM_COVERAGE). */
export const MIN_VALUE_COVERAGE = 0.95;
/** Up to this many campaigns in each list. */
export const CAMPAIGN_LIST = 5;
/** Within a złoty of zero a campaign neither earns nor loses. */
const ZERO_BAND = 100;

export type CampaignPlatform = "meta" | "google" | "tiktok";

export const PLATFORM_LABEL: Record<CampaignPlatform, string> = { meta: "Meta", google: "Google", tiktok: "TikTok" };

const PROVIDER_PLATFORM: Readonly<Record<string, CampaignPlatform>> = {
  meta_ads: "meta",
  google_ads: "google",
  tiktok_ads: "tiktok",
};

/** One ads_daily row as the campaign read selects it (raw_data keys as lib/ecom/mer-data reads them). */
export interface CampaignClaimRow {
  provider: string;
  campaignId: string;
  campaignName: string | null;
  date: string;
  /** Grosze. */
  spend: unknown;
  /** raw_data->purchases. */
  purchases: unknown;
  /** raw_data->purchase_value: PLN, major units. */
  purchaseValue: unknown;
  /** raw_data->>purchase_source (Google): "purchase" = PURCHASE category only. */
  purchaseSource: unknown;
}

/** One campaign over the compared days. */
export interface CampaignClaim {
  platform: CampaignPlatform;
  campaignId: string;
  /** Its newest non-empty name. */
  name: string;
  /** Grosze. */
  spend: number;
  /** Spend on rows whose purchase numbers are known. */
  knownSpend: number;
  /** Purchase value the platform gives the campaign, on the known rows (grosze). */
  value: number;
}

const num = (v: unknown): number => {
  if (v === null || v === undefined || v === "") return Number.NaN;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : Number.NaN;
};
const orZero = (v: unknown) => {
  const n = num(v);
  return Number.isNaN(n) ? 0 : n;
};

/**
 * Days as inclusive [start, end] spans of consecutive dates - the compared
 * days (finished, with shop sales) in a compact, cache-key-friendly form.
 */
export function daySpans(dates: readonly string[]): Array<[string, string]> {
  const sorted = [...new Set(dates)].sort();
  const out: Array<[string, string]> = [];
  const next = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  for (const d of sorted) {
    const last = out[out.length - 1];
    if (last && next(last[1]) === d) last[1] = d;
    else out.push([d, d]);
  }
  return out;
}

export function inSpans(date: string, spans: ReadonlyArray<readonly [string, string]>): boolean {
  return spans.some(([a, b]) => date >= a && date <= b);
}

/**
 * Campaign totals from ads_daily rows, the platforms' claims read as the MER
 * card reads them: a Meta row is known when the sync stored its purchases,
 * a Google row only when it could tell purchase conversions apart
 * (purchase_source "purchase"); TikTok rows carry no purchase value at all.
 * Rows outside `keep` (days without shop sales) are left out.
 */
export function sumCampaignClaims(rows: readonly CampaignClaimRow[], keep?: (date: string) => boolean): CampaignClaim[] {
  const byKey = new Map<string, CampaignClaim>();
  for (const r of rows) {
    const platform = PROVIDER_PLATFORM[r.provider];
    if (!platform || (keep && !keep(r.date))) continue;
    const key = `${platform}:${r.campaignId}`;
    let c = byKey.get(key);
    if (!c) {
      c = { platform, campaignId: r.campaignId, name: r.campaignId, spend: 0, knownSpend: 0, value: 0 };
      byKey.set(key, c);
    }
    // Rows come in date order: the last name seen is the newest.
    if (r.campaignName) c.name = r.campaignName;
    const spend = Math.max(0, orZero(r.spend));
    c.spend += spend;
    const known =
      platform === "meta" ? !Number.isNaN(num(r.purchases)) : platform === "google" ? r.purchaseSource === "purchase" : false;
    if (!known) continue;
    c.knownSpend += spend;
    c.value += Math.max(0, Math.round(orZero(r.purchaseValue) * 100));
  }
  return [...byKey.values()];
}

export interface CampaignProfit {
  key: string;
  platform: CampaignPlatform;
  name: string;
  spend: number;
  /** The shop's sales this campaign is given (gross, grosze). */
  revenue: number;
  /** "value": by the purchase value its platform reports; "spend": by its share of spend (platform reports no value). */
  basis: "value" | "spend";
  /** Gross profit on the goods: revenue / (1 + VAT) x blended margin. */
  productProfit: number;
  returns: number;
  fees: number;
  /** productProfit - returns - fees - spend. */
  net: number;
}

export interface CampaignProfitView {
  /** Every campaign with spend or sales, most profitable first. */
  campaigns: CampaignProfit[];
  earners: CampaignProfit[];
  losers: CampaignProfit[];
  /** Campaigns in neither list (too many, or about zero). */
  rest: number;
  /** Platforms split by their reported purchase value / by share of spend. */
  byValue: CampaignPlatform[];
  bySpend: CampaignPlatform[];
  /**
   * The platforms claim less than the shop sold in their part: every
   * campaign gets what its platform reports and the rest of the sales stays
   * unassigned (organic, newsletter, direct visits).
   */
  capped: boolean;
  /** Sales given to campaigns, their spend, and the sum of their net. */
  revenue: number;
  spend: number;
  net: number;
  marginPct: number;
}

export type CampaignWindow = "ok" | "short" | "long";

/** Whether the period suits a per-campaign split, before anything is read. */
export function campaignWindow(revenueDays: number, spanDays: number): CampaignWindow {
  if (spanDays > MAX_CAMPAIGN_DAYS) return "long";
  if (revenueDays < MIN_CAMPAIGN_DAYS) return "short";
  return "ok";
}

export type CampaignProfitResult =
  | { status: "ok"; view: CampaignProfitView }
  | { status: "short"; days: number }
  | { status: "long" }
  /** No platform reports purchase value for the period: a split by spend alone would say nothing. */
  | { status: "no-value" }
  | { status: "no-campaigns" }
  | { status: "failed" };

/**
 * Net profit per campaign - an estimate, and the page says so: the shop's
 * sales over the compared days are split across campaigns by the purchase
 * value each platform reports for them (lib/ecom/mer's claims, campaign by
 * campaign). Plainly:
 * - the sales are first split between platforms that report a purchase
 *   value and those that don't (TikTok, or a platform with patchy data) by
 *   their share of the ad spend;
 * - the value part goes to campaigns by their reported value, but never
 *   above it: when the platforms claim less than that part, each campaign
 *   gets exactly its claim and the rest stays with organic sales; the
 *   spend part then gets the same return per złoty (its campaigns by
 *   spend);
 * - per campaign: sales / (1 + VAT) x the period's blended margin -
 *   returns (margin lost on that share) - payment fees - its spend.
 * Null for engagement clients and without sales or a margin.
 */
export function campaignProfits(input: {
  shop: boolean;
  claims: readonly CampaignClaim[];
  /** The shop's gross sales over the compared days. */
  revenue: number;
  rates: Rates;
  /** The period's gross margin on net sales (NetProfitView.blendedMarginPct). */
  blendedMarginPct: number | null;
  limit?: number;
}): CampaignProfitResult | null {
  const { shop, claims, revenue, rates, blendedMarginPct, limit = CAMPAIGN_LIST } = input;
  if (!shop || !(revenue > 0) || blendedMarginPct === null) return null;
  const platforms = ["meta", "google", "tiktok"] as const;
  const per = Object.fromEntries(
    platforms.map((p) => {
      const list = claims.filter((c) => c.platform === p);
      return [
        p,
        {
          spend: list.reduce((a, c) => a + c.spend, 0),
          knownSpend: list.reduce((a, c) => a + c.knownSpend, 0),
          value: list.reduce((a, c) => a + c.value, 0),
        },
      ];
    })
  ) as Record<CampaignPlatform, { spend: number; knownSpend: number; value: number }>;
  const active = platforms.filter((p) => per[p].spend > 0);
  if (active.length === 0) return { status: "no-campaigns" };
  const byValue = active.filter(
    (p) => p !== "tiktok" && per[p].knownSpend / per[p].spend >= MIN_VALUE_COVERAGE && per[p].value > 0
  );
  if (byValue.length === 0) return { status: "no-value" };
  const bySpend = active.filter((p) => !byValue.includes(p));
  const valued = new Set<CampaignPlatform>(byValue);

  const list = claims.filter((c) => c.spend > 0 || (valued.has(c.platform) && c.value > 0));
  const spendAll = list.reduce((a, c) => a + c.spend, 0);
  const spendS = list.filter((c) => !valued.has(c.platform)).reduce((a, c) => a + c.spend, 0);
  const claimed = list.filter((c) => valued.has(c.platform)).reduce((a, c) => a + c.value, 0);
  const poolS = spendAll > 0 ? (revenue * spendS) / spendAll : 0;
  const poolV = revenue - poolS;
  const toValue = Math.min(poolV, claimed);
  // The return per złoty the value platforms show (after the cap) carries over to the rest.
  const k = poolV > 0 ? toValue / poolV : 0;

  const divisor = 1 + rates.vatPct / 100;
  const campaigns: CampaignProfit[] = list.map((c) => {
    const basis = valued.has(c.platform) ? "value" : "spend";
    const share =
      basis === "value" ? (claimed > 0 ? (toValue * c.value) / claimed : 0) : spendS > 0 ? (poolS * k * c.spend) / spendS : 0;
    const allocated = Math.round(share);
    const productProfit = Math.round((allocated / divisor) * (blendedMarginPct / 100));
    const returns = Math.round((productProfit * rates.returnPct) / 100);
    const fees = Math.round((allocated * rates.feePct) / 100);
    return {
      key: `${c.platform}:${c.campaignId}`,
      platform: c.platform,
      name: c.name,
      spend: c.spend,
      revenue: allocated,
      basis,
      productProfit,
      returns,
      fees,
      net: productProfit - returns - fees - c.spend,
    };
  });
  campaigns.sort((a, b) => b.net - a.net || b.revenue - a.revenue || a.name.localeCompare(b.name, "pl"));
  const earners = campaigns.filter((c) => c.net >= ZERO_BAND).slice(0, limit);
  const losers = campaigns
    .filter((c) => c.net <= -ZERO_BAND)
    .sort((a, b) => a.net - b.net || b.spend - a.spend)
    .slice(0, limit);
  return {
    status: "ok",
    view: {
      campaigns,
      earners,
      losers,
      rest: campaigns.length - earners.length - losers.length,
      byValue,
      bySpend,
      capped: claimed < poolV,
      revenue: campaigns.reduce((a, c) => a + c.revenue, 0),
      spend: campaigns.reduce((a, c) => a + c.spend, 0),
      net: campaigns.reduce((a, c) => a + c.net, 0),
      marginPct: blendedMarginPct,
    },
  };
}

/** "Meta, Google i TikTok" */
function listPl(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} i ${items[items.length - 1]}`;
}

/** The plain-language notes under the campaign lists ("Jak to liczymy"). */
export function campaignNotes(v: Pick<CampaignProfitView, "byValue" | "bySpend" | "capped" | "marginPct">, rates: Rates): string[] {
  const value = listPl(v.byValue.map((p) => PLATFORM_LABEL[p]));
  const notes = [
    `Sprzedaż sklepu z tych dni dzielimy między kampanie według wartości zakupów, którą ${value} ${v.byValue.length > 1 ? "przypisują" : "przypisuje"} każdej kampanii. To szacunek: platformy liczą zakup w dniu kontaktu z reklamą i każda uznaje za swoje także zamówienia, które przypisuje sobie druga.`,
  ];
  if (v.bySpend.length) {
    const spend = listPl(v.bySpend.map((p) => PLATFORM_LABEL[p]));
    notes.push(
      `${spend} nie ${v.bySpend.length > 1 ? "podają" : "podaje"} wartości zakupów za cały okres, więc ${v.bySpend.length > 1 ? "ich" : "jego"} kampanie dostają część sprzedaży według udziału w wydatkach - z takim samym zwrotem z każdej złotówki jak reszta.`
    );
  }
  notes.push(
    v.capped
      ? "Platformy przypisują sobie mniej, niż sklep sprzedał, więc każda kampania dostaje tyle, ile podaje jej platforma - resztę sprzedaży przyniosły wejścia bez reklam (wyszukiwarka, newsletter, wejścia bezpośrednie)."
      : "Platformy przypisują sobie więcej, niż sklep sprzedał, więc ich liczby zmniejszamy w tej samej proporcji - żadna kampania nie dostaje więcej, niż sklep naprawdę sprzedał."
  );
  const rest = [`marża ${v.marginPct.toLocaleString("pl-PL", { maximumFractionDigits: 1 })}% (średnia z okresu)`];
  if (rates.returnPct > 0) rest.push("zwroty");
  if (rates.feePct > 0) rest.push("prowizje płatności");
  notes.push(`Zysk netto kampanii = sprzedaż${rates.vatPct > 0 ? " bez VAT" : ""} × ${listPl(rest)} − wydatki kampanii. Koszty spoza integracji (Pinterest, Bing i inne) nie należą do żadnej kampanii.`);
  return notes;
}

// ---------------------------------------------------------- weekly e-mail

export interface WeeklyNetLine {
  /** "12 400 zł" / "−1 200 zł". */
  value: string;
  negative: boolean;
  /** Against the week before, when both weeks have sales on the same number of days. */
  change: { text: string; tone: "good" | "bad" | "flat" } | null;
  /** The week before, "11 500 zł", when the two are compared. */
  previous: string | null;
  /** "z 5 dni, za które sklep przesłał sprzedaż" when the week isn't whole. */
  note: string | null;
}

/**
 * "Zysk netto" in the Monday e-mail: the finished week's net profit and the
 * change against the week before. A percent only on a positive base (from a
 * loss to a profit is no percentage); weeks with sales on a different
 * number of days aren't compared. Null for engagement clients, and when the
 * week has no shop sales.
 */
export function weeklyNetLine(input: { shop: boolean; cur: ProfitTotals | null; prev: ProfitTotals | null }): WeeklyNetLine | null {
  const { shop, cur, prev } = input;
  if (!shop || !cur || cur.days === 0) return null;
  const comparable = !!prev && prev.days === cur.days;
  let change: WeeklyNetLine["change"] = null;
  if (comparable && prev && prev.net > 0) {
    const ratio = cur.net / prev.net - 1;
    const pct = Math.round(Math.abs(ratio) * 100);
    change =
      pct < 3
        ? { text: "podobnie jak tydzień wcześniej", tone: "flat" }
        : { text: `o ${pct}% ${ratio > 0 ? "więcej" : "mniej"} niż tydzień wcześniej`, tone: ratio > 0 ? "good" : "bad" };
  } else if (comparable && prev && prev.net <= 0 && cur.net !== prev.net) {
    // From a loss: say which way it went, in money.
    change = { text: cur.net > prev.net ? "lepiej niż tydzień wcześniej" : "gorzej niż tydzień wcześniej", tone: cur.net > prev.net ? "good" : "bad" };
  }
  return {
    value: plnSigned(cur.net),
    negative: cur.net < 0,
    change,
    previous: comparable && prev ? plnSigned(prev.net) : null,
    note: cur.days < 7 ? `z ${cur.days} ${cur.days === 1 ? "dnia" : "dni"}, za które sklep przesłał sprzedaż` : null,
  };
}

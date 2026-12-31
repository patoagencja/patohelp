import { getAdsDayTotals } from "@/lib/dashboard/ads-totals";
import { syncCached } from "@/lib/dashboard/sync-cache";
import { blackFriday } from "@/lib/ecom/insights";
import {
  campaignProfits,
  type CampaignProfitResult,
  campaignWindow,
  daySpans,
  productProfitTable,
} from "@/lib/net-profit/breakdown";
import {
  buildNetProfit,
  type DayProfit,
  type NetProfitView,
  netProfitYearAgo,
  type ProfitTotals,
  profitRowsOf,
  sumProfits,
} from "@/lib/net-profit/calc";
import { loadCampaignClaims } from "@/lib/net-profit/campaigns-data";
import {
  buildMarginIndex,
  type DayMix,
  dayMixes,
  type MarginIndex,
  type MatchSummary,
  matchSummary,
  type ProductMix,
  productMix,
  type ProductSaleRow,
} from "@/lib/net-profit/margins";
import { type NetProfitConfig, readNetProfitConfig } from "@/lib/net-profit/store";
import type { MarginsFileInfo, NetProfitData } from "@/lib/net-profit/types";
import { shopPushStamp } from "@/lib/season/load";
import { isMissingTableError } from "@/lib/shop/parse";
import { getShopSales, getShopSalesCoverage } from "@/lib/shop/sales";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAll } from "@/lib/supabase/fetch-all";

import {
  addDaysIso,
  type ApiChannel,
  buildDailyNetView,
  type CompareMode,
  type DailyNetView,
  datesBetween,
  diffDaysIso,
  MANUAL_CHANNELS,
  mergeDayInputs,
  type NetRange,
  PROVIDER_CHANNEL,
  readWindows,
  sideOf,
  yearsOf,
} from "./calc";
import { cellKey } from "./paste";

// Read side of "Wynik dzień po dniu". Service-role reads: call ONLY with a
// client id the viewer was verified to see (getClientBySlug), never with one
// taken from the request. Nothing here calls Meta, Google or the shop - it
// reads what the crons and the shop feed already wrote to Supabase.

/** The migration that creates manual_ad_costs (named on the page until it runs). */
export const MANUAL_COSTS_MIGRATION = "0046_manual_ad_costs.sql";

type Window = { start: string; end: string };

interface SyncedDays {
  /** False until the shop sales migration (0038) has run. */
  shopAvailable: boolean;
  /** First / last day the shop ever reported (null = never). */
  shopFirst: string | null;
  shopLast: string | null;
  /** Shop revenue per day, grosze (only days the shop reported). */
  revenue: Record<string, number>;
  /** Integration spend per day and channel, grosze (only days with rows). */
  api: Record<string, Partial<Record<ApiChannel, number>>>;
  /** Per day, the revenue with a margin from the margins file and the profit on it (net profit). */
  mixes: Record<string, DayMix>;
  /** How the file's margins meet the products sold in the range; null without a product split. */
  products: MatchSummary | null;
  /** The range's finished days by product, for the product table; null without a product split. */
  productMix: ProductMix | null;
}

/** The margins file as the cached read needs it: the index, and its upload stamp for the cache key. */
interface MarginsInput {
  index: MarginIndex | null;
  stamp: string;
}

/**
 * Shop revenue and integration spend for the windows. The revenue is the
 * shop's own daily total (lib/shop/sales getShopSales().days): the ingest
 * stores each day at ONE level of detail (per market/product or one "all"
 * row - mixedGranularityDate rejects a mix, and every push or CSV upload
 * replaces its days first), so summing a day's rows never counts an order
 * twice. Cached per sync stamp and shop push like the season view.
 */
async function readSyncedDays(
  clientId: string,
  windows: Window[],
  margins: MarginsInput,
  /** Last finished day of the range: the product table stops there, as the card's total does. */
  productEnd: string
): Promise<SyncedDays> {
  const shopStamp = await shopPushStamp(clientId);
  return syncCached(
    "daily-net-v3",
    clientId,
    // The margins file is edited by people: its upload stamp keys the mix.
    [...windows.flatMap((w) => [w.start, w.end]), shopStamp, margins.stamp, productEnd],
    async () => {
      const admin = createAdminClient();
      const [coverage, shop, ads] = await Promise.all([
        getShopSalesCoverage(clientId).catch(() => null),
        Promise.all(windows.map((w) => getShopSales(clientId, w.start, w.end))),
        Promise.all(windows.map((w) => getAdsDayTotals(admin, clientId, w.start, w.end))),
      ]);
      const revenue: SyncedDays["revenue"] = {};
      for (const s of shop) for (const d of s.days) revenue[d.date] = d.revenue;
      const api: SyncedDays["api"] = {};
      for (const rows of ads) {
        for (const r of rows) {
          const channel = PROVIDER_CHANNEL[r.provider];
          if (!channel) continue;
          const day = (api[r.date] ??= {});
          // Windows can touch at their edges; a day is read once per window
          // but the value is the same, so assign rather than add.
          day[channel] = r.spend;
        }
      }
      // Product rows once each: a long custom range's window can overlap last year's.
      const productRows = new Map<string, ProductSaleRow>();
      const rangeRows: ProductSaleRow[] = [];
      shop.forEach((s, w) => {
        for (const r of s.rows) {
          const row = { date: r.date, product: r.product, revenue: r.revenue };
          productRows.set(`${r.date}\u0000${r.market}\u0000${r.product}`, row);
          if (w === 0) rangeRows.push(row);
        }
      });
      const index = margins.index ?? buildMarginIndex([]);
      const summary = matchSummary(rangeRows, index, 300);
      const finishedRows = rangeRows.filter((r) => r.date <= productEnd);
      return {
        shopAvailable: shop.every((s) => s.available) && coverage?.available !== false,
        shopFirst: coverage?.minDate ?? null,
        shopLast: coverage?.maxDate ?? null,
        revenue,
        api,
        mixes: dayMixes([...productRows.values()], index),
        products: summary.productCount > 0 ? summary : null,
        productMix: finishedRows.some((r) => r.product !== "") ? productMix(finishedRows, index) : null,
      };
    }
  );
}

export interface ManualCosts {
  /** False until migration 0046 has run: the page hides the grid and says so. */
  available: boolean;
  /** The read failed for another reason (the grid is hidden, the page says so). */
  failed?: boolean;
  /** cellKey(date, channel) -> grosze. */
  values: Record<string, number>;
}

/** Hand-entered costs over the windows. Read live: people edit them. */
export async function getManualCosts(clientId: string, windows: Window[]): Promise<ManualCosts> {
  const admin = createAdminClient();
  // Probe first: fetchAll turns errors into plain Errors and drops the code
  // that tells "migration not run" apart from a real failure.
  const probe = await admin.from("manual_ad_costs").select("date").eq("client_id", clientId).limit(1);
  if (probe.error) {
    if (isMissingTableError(probe.error)) return { available: false, values: {} };
    throw new Error(`manual_ad_costs read failed: ${probe.error.message}`);
  }
  if (!probe.data?.length) return { available: true, values: {} };
  const parts = await Promise.all(
    windows.map((w) =>
      fetchAll<{ date: string; channel: string; amount_minor_units: number | string }>((from, to) =>
        admin
          .from("manual_ad_costs")
          .select("date, channel, amount_minor_units")
          .eq("client_id", clientId)
          .gte("date", w.start)
          .lte("date", w.end)
          // (date, channel) is unique per client: a total order for paging.
          .order("date", { ascending: true })
          .order("channel", { ascending: true })
          .range(from, to)
      )
    )
  );
  const values: Record<string, number> = {};
  for (const rows of parts) {
    for (const r of rows) {
      if (!(MANUAL_CHANNELS as readonly string[]).includes(r.channel)) continue;
      const v = Number(r.amount_minor_units) || 0;
      if (v > 0) values[cellKey(String(r.date).slice(0, 10), r.channel)] = v;
    }
  }
  return { available: true, values };
}

export interface DailyNetData extends DailyNetView {
  shop: { available: boolean; first: string | null; last: string | null };
  manual: ManualCosts;
  /** Days in the range where the TikTok integration has data (a hand entry there is ignored). */
  tiktokApiDates: string[];
  netProfit: NetProfitData;
}

const NO_CONFIG: NetProfitConfig = {
  settings: { marginPct: null, vatPct: 23, feePct: 0, returnPct: 0 },
  marginAvailable: true,
  storeOk: false,
  margins: null,
};

export async function loadDailyNet(
  clientId: string,
  range: NetRange,
  mode: CompareMode,
  today: string
): Promise<DailyNetData> {
  const windows = readWindows(range);
  const manualRead = getManualCosts(clientId, windows).catch((err) => {
    // A failed hand-cost read must not take the page down: the table
    // then shows integrations only, and the grid stays hidden.
    console.error("[wynik] manual costs read failed", err);
    return { available: true, failed: true, values: {} } satisfies ManualCosts;
  });
  // The margins file keys the cached read below, so it comes first; the shop
  // push stamp (the other part of that key) is read alongside it.
  void shopPushStamp(clientId);
  let configFailed = false;
  const config = await readNetProfitConfig(createAdminClient(), clientId).catch((err) => {
    console.error("[wynik] net profit settings read failed", err);
    configFailed = true;
    return NO_CONFIG;
  });
  // Rates or the file unreadable: showing net profit with defaults in their
  // place would be a wrong number, so the section says so instead.
  if (!config.storeOk) configFailed = true;
  const rules = config.margins?.rules ?? [];
  const margins: MarginsInput = {
    index: rules.length ? buildMarginIndex(rules) : null,
    stamp: config.margins ? `${config.margins.uploadedAt}:${rules.length}` : "none",
  };
  const yesterday = addDaysIso(today, -1);
  const productEnd = range.end < yesterday ? range.end : yesterday;
  const [synced, manual] = await Promise.all([readSyncedDays(clientId, windows, margins, productEnd), manualRead]);
  const days = mergeDayInputs(synced.revenue, synced.api, manual.values);
  const view = buildDailyNetView(range, mode, today, days, yearsOf(range).map(blackFriday));
  const { margins: file, ...configRest } = config;
  const profit = configFailed ? null : buildNetProfit(profitRowsOf(view.rows), synced.mixes, config.settings);
  return {
    ...view,
    shop: { available: synced.shopAvailable, first: synced.shopFirst, last: synced.shopLast },
    manual,
    tiktokApiDates: view.rows.filter((r) => r.spend.source.tiktok === "api").map((r) => r.date),
    netProfit: {
      view: profit,
      products: synced.products,
      productTable: profit ? productProfitTable(synced.productMix, profit.settings) : null,
      yearAgo: profit ? netProfitYearAgo(view.rows, synced.mixes, config.settings) : null,
      campaigns: profit ? campaignSection(clientId, view, profit, range.start, productEnd) : null,
      config: { ...configRest, file: file ? describeFile(file) : null },
      failed: configFailed || undefined,
    },
  };
}

/**
 * "Zysk netto na kampaniach" for the finished days with shop sales - the
 * days the card's total is made of. A promise: the page streams it in under
 * the card. Periods too short or too long resolve at once, without a read.
 */
function campaignSection(
  clientId: string,
  view: DailyNetView,
  profit: NetProfitView,
  start: string,
  productEnd: string
): Promise<CampaignProfitResult | null> | CampaignProfitResult | null {
  if (profit.total.revenue <= 0) return null;
  const dates = view.rows.filter((r) => !r.partial && r.revenue !== null).map((r) => r.date);
  const window = campaignWindow(dates.length, start <= productEnd ? diffDaysIso(start, productEnd) + 1 : 0);
  if (window === "long") return { status: "long" };
  if (window === "short") return { status: "short", days: dates.length };
  return loadCampaignClaims(clientId, daySpans(dates))
    .then((claims) =>
      campaignProfits({
        shop: true,
        claims,
        revenue: profit.total.revenue,
        rates: profit.settings,
        blendedMarginPct: profit.blendedMarginPct,
      })
    )
    .catch((err): CampaignProfitResult => {
      console.error("[wynik] campaign claims read failed", err);
      return { status: "failed" };
    });
}

function describeFile(file: NonNullable<NetProfitConfig["margins"]>): MarginsFileInfo {
  let products = 0;
  let categories = 0;
  for (const r of file.rules) {
    if (r.product || r.sku) {
      if (r.marginPct !== null) products += 1;
    } else if (r.category && r.marginPct !== null) {
      categories += 1;
    }
  }
  return { fileName: file.fileName, uploadedAt: file.uploadedAt, rules: file.rules.length, products, categories };
}

// ------------------------------------------------- outside the Wynik page

export interface NetProfitDays {
  /** Net profit per day with shop sales (finished days only - callers pass past days). */
  byDate: Record<string, DayProfit>;
}

/** The synced side of a short net-profit window (JSON-safe: it is cached). */
interface NetDays {
  /** False until the shop sales migration (0038) has run. */
  available: boolean;
  /** Shop revenue per day, grosze (only days the shop reported). */
  revenue: Record<string, number>;
  /** Integration spend per day and channel, grosze (only days with rows). */
  api: Record<string, Partial<Record<ApiChannel, number>>>;
  /** The shop's rows, for the per-product margins (dayMixes). */
  rows: ProductSaleRow[];
}

/**
 * The shop's own sales and the integrations' spend over [start, end],
 * cached per sync stamp and shop push like Wynik's own read: Dziś asks for
 * yesterday on every view, the Monday e-mail for two weeks. Only synced
 * data goes in; the settings and hand-entered costs are read live.
 */
function readNetDays(clientId: string, start: string, end: string): Promise<NetDays> {
  return shopPushStamp(clientId).then((shopStamp) =>
    syncCached("net-days-v1", clientId, [start, end, shopStamp], async () => {
      const [shop, ads] = await Promise.all([
        getShopSales(clientId, start, end),
        getAdsDayTotals(createAdminClient(), clientId, start, end),
      ]);
      const revenue: NetDays["revenue"] = {};
      for (const d of shop.days) revenue[d.date] = d.revenue;
      const api: NetDays["api"] = {};
      for (const r of ads) {
        const channel = PROVIDER_CHANNEL[r.provider];
        if (channel) (api[r.date] ??= {})[channel] = r.spend;
      }
      return {
        available: shop.available,
        revenue,
        api,
        rows: shop.rows.map((r) => ({ date: r.date, product: r.product, revenue: r.revenue })),
      };
    })
  );
}

/**
 * Net profit per day over [start, end] for the weekly e-mail and Dziś, the
 * Wynik page's model on a short window: the shop's own sales, every ad
 * channel (integrations and hand-entered costs), the margins file. Null when
 * net profit isn't set up (no default margin, settings unreadable) or the
 * shop sales table isn't there. Service-role reads: call ONLY with a client
 * id that was verified (the cron's own client list, getClientBySlug).
 */
export async function loadNetProfitDays(clientId: string, start: string, end: string): Promise<NetProfitDays | null> {
  const admin = createAdminClient();
  // Settings first: most shops haven't set a margin, and then nothing else is read.
  const config = await readNetProfitConfig(admin, clientId);
  if (!config.storeOk || config.settings.marginPct === null) return null;
  const window = [{ start, end }];
  const [shop, manual] = await Promise.all([
    readNetDays(clientId, start, end),
    // Hand-entered costs are a part of the ads; without them the figure would be too high.
    // Read live: people edit them.
    getManualCosts(clientId, window),
  ]);
  if (!shop.available) return null;
  const days = mergeDayInputs(shop.revenue, shop.api, manual.values);
  const rules = config.margins?.rules ?? [];
  const mixes = rules.length ? dayMixes(shop.rows, buildMarginIndex(rules)) : {};
  const rows = datesBetween(start, end).map((date) => {
    const side = sideOf(date, days);
    return { date, revenue: side.revenue, ads: side.spend.total, partial: false };
  });
  const view = buildNetProfit(rows, mixes, config.settings);
  return view ? { byDate: view.byDate } : null;
}

/** The days of [start, end] summed (days without shop sales add nothing). */
export function netProfitTotal(days: NetProfitDays, start: string, end: string): ProfitTotals {
  return sumProfits(datesBetween(start, end).flatMap((d) => (days.byDate[d] ? [days.byDate[d]] : [])));
}

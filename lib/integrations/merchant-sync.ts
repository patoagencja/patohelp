import type { SupabaseClient } from "@supabase/supabase-js";

import { describeError } from "@/lib/integrations/errors";
import { getShoppingProductCosts, withQueryTimeout, type GoogleAdsAuth } from "@/lib/integrations/google-ads";
import { listMerchantProducts } from "@/lib/integrations/merchant-center";
import {
  ADS_DAYS,
  addPage,
  buildAdsSignal,
  buildSalesSignal,
  emptySnapshot,
  finishScan,
  MERCHANT_CONFIG_KEY,
  MERCHANT_STATUS_KEY,
  merchantDue,
  readMerchantConfig,
  readMerchantSnapshot,
  recordAccessOk,
  recordFailure,
  resumableScan,
  SALES_DAYS,
  scanComplete,
  shoppingCostsFromRows,
  startScan,
  type MerchantAccess,
  type MerchantConfig,
  type SalesSignal,
  type SignalEntry,
  type TrafficSignals,
} from "@/lib/integrations/merchant-status";
import { readSyncState, readSyncStates, writeSyncState } from "@/lib/integrations/sync-state";
import { isMissingTableError } from "@/lib/shop/parse";
import { fetchAll } from "@/lib/supabase/fetch-all";

// The sync side of "Reklamy na produkty bez stanu": the refresh-ads-google
// cron calls this last, for shops with a Merchant Center id, under what is
// left of its time budget. A client is scanned about every 6 hours
// (merchant-status.ts SCAN_EVERY_MS); a big catalogue continues over runs
// with the page token. Never called on page load: the alert scan only reads
// the snapshot.

/** Per request: a page of 1000 products, or one account's product costs. */
const REQUEST_CAP_MS = 10_000;
/** A new scan needs room for its signals and at least one page. */
const MIN_START_MS = 9_000;
/** No page starts with less than this left. */
const MIN_PAGE_MS = 3_000;

export interface MerchantStepInput {
  clientId: string;
  auth: GoogleAdsAuth;
  /** Selected Google Ads accounts (video-only ones are skipped: no products). */
  accounts: ReadonlyArray<{ id: string; video_only?: boolean }>;
  /** Rate to PLN of an account's money over the ads window (null: its costs are left out). */
  rateFor: (accountId: string, from: string, to: string) => Promise<number | null>;
  /** Warsaw today. */
  today: string;
  now?: Date;
  /** Milliseconds left before every request of the step must have ended. */
  remainingMs: () => number;
}

export interface MerchantStepResult {
  ran: boolean;
  pages: number;
  finished: boolean;
  access: MerchantAccess | null;
}

const addDaysIso = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Saved Merchant Center ids of the given clients, in one read (empty when unreadable). */
export async function readMerchantConfigs(admin: SupabaseClient, clientIds: string[]): Promise<Map<string, MerchantConfig>> {
  const out = new Map<string, MerchantConfig>();
  const states = await readSyncStates<unknown>(admin, clientIds, MERCHANT_CONFIG_KEY);
  for (const [id, v] of states ?? []) {
    const config = readMerchantConfig(v);
    if (config) out.set(id, config);
  }
  return out;
}

/** `work`, or null once `ms` have passed (the late answer is ignored). */
function withinOrNull<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Cost and clicks per product from every selected account, side by side. */
async function adsSignal(input: MerchantStepInput, merchantId: string, window: { from: string; to: string }) {
  const accounts = input.accounts.filter((a) => a.video_only !== true);
  const cap = Math.min(REQUEST_CAP_MS, Math.max(2_000, input.remainingMs() - MIN_PAGE_MS));
  const perAccount = await Promise.all(
    accounts.map(async (a): Promise<Map<string, SignalEntry> | null> => {
      try {
        const [rows, rate] = await Promise.all([
          withQueryTimeout(cap, () => getShoppingProductCosts(input.auth, a.id, window.from, window.to)),
          // A foreign account's NBP rate shares the query's cap: a slow NBP
          // (two 15 s attempts) must not hold the cron past maxDuration. No
          // rate in time = its costs left out, as with no rate at all.
          withinOrNull(input.rateFor(a.id, window.from, window.to), cap),
        ]);
        if (rate === null) {
          console.warn(`[merchant] no exchange rate for ${a.id}, its product costs left out`);
          return null;
        }
        return shoppingCostsFromRows(rows, merchantId, rate);
      } catch (err) {
        console.warn(`[merchant] product costs of ${a.id} failed`, describeError(err));
        return null;
      }
    })
  );
  return buildAdsSignal(perAccount, window);
}

/** The shop's own sales per product (its feed), else GA4 items; null rows = unreadable. */
async function salesSignal(admin: SupabaseClient, clientId: string, window: { from: string; to: string }): Promise<SalesSignal> {
  let shop: Array<Record<string, unknown>> | null = null;
  try {
    shop = await fetchAll<Record<string, unknown>>((from, to) =>
      admin
        .from("shop_sales_daily")
        .select("date, market, product, orders, revenue_minor_units")
        .eq("client_id", clientId)
        .neq("product", "")
        .gte("date", window.from)
        .lte("date", window.to)
        .order("date", { ascending: true })
        .order("market", { ascending: true })
        .order("product", { ascending: true })
        .range(from, to)
    );
  } catch (err) {
    if (!isMissingTableError(err as { code?: string })) console.warn("[merchant] shop sales unreadable", describeError(err));
  }
  if (shop?.length) return buildSalesSignal(shop, null, window);
  let ga4: Array<Record<string, unknown>> | null = null;
  try {
    ga4 = await fetchAll<Record<string, unknown>>((from, to) =>
      admin
        .from("ga4_items_daily")
        .select("id, date, item_id, item_name, quantity, revenue_minor_units")
        .eq("client_id", clientId)
        .gte("date", window.from)
        .lte("date", window.to)
        .order("date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
    );
  } catch (err) {
    console.warn("[merchant] GA4 items unreadable", describeError(err));
  }
  return buildSalesSignal(shop, ga4, window);
}

/**
 * One client's Merchant Center step: if due, take the traffic signals (a
 * new scan) or pick up the scan in progress, read pages while there is
 * room, and store the snapshot. Never throws for Google's answers; a store
 * that can't be read means nothing is written (it would wipe the stored one).
 */
export async function checkMerchantProducts(
  admin: SupabaseClient,
  input: MerchantStepInput,
  config: MerchantConfig
): Promise<MerchantStepResult> {
  const result: MerchantStepResult = { ran: false, pages: 0, finished: false, access: null };
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const read = await readSyncState<unknown>(admin, input.clientId, MERCHANT_STATUS_KEY);
  if (!read.ok) return result;
  const stored = readMerchantSnapshot(read.value);
  if (!merchantDue(stored, config, nowMs)) return result;
  let snap = stored && stored.merchantId === config.merchantId ? stored : emptySnapshot(config.merchantId);

  let scan = resumableScan(snap, config.merchantId, nowMs);
  if (!scan) {
    if (input.remainingMs() < MIN_START_MS) return result;
    const to = addDaysIso(input.today, -1);
    const [ads, sales] = await Promise.all([
      adsSignal(input, config.merchantId, { from: addDaysIso(input.today, -ADS_DAYS), to }),
      salesSignal(admin, input.clientId, { from: addDaysIso(input.today, -SALES_DAYS), to }),
    ]);
    const signals: TrafficSignals = { ads, sales };
    scan = startScan(nowIso, signals);
  }
  result.ran = true;

  while (input.remainingMs() > MIN_PAGE_MS) {
    const page = await listMerchantProducts(config.merchantId, {
      pageToken: scan.pageToken,
      timeoutMs: Math.min(REQUEST_CAP_MS, input.remainingMs() - 500),
    });
    if (!page.ok) {
      // Passing trouble keeps the progress made (the scan); an access problem ends it.
      snap = recordFailure({ ...snap, scan }, page.failure, nowIso);
      result.access = snap.access;
      if (page.failure.transient) {
        console.warn(`[merchant] ${config.merchantId} answered with passing trouble`, page.failure.detail);
      } else {
        console.warn(`[merchant] ${config.merchantId}: ${page.failure.access}`, page.failure.detail);
      }
      await writeSyncState(admin, input.clientId, MERCHANT_STATUS_KEY, snap);
      return result;
    }
    result.pages += 1;
    scan = addPage(scan, page.offers, page.nextPageToken);
    if (scanComplete(scan)) {
      snap = finishScan(snap, scan, input.today, nowIso);
      result.finished = true;
      result.access = "ok";
      await writeSyncState(admin, input.clientId, MERCHANT_STATUS_KEY, snap);
      return result;
    }
  }
  // Out of room: the next run continues from the page token (a scan that
  // read no page yet starts over, and says nothing about access).
  snap = result.pages > 0 ? { ...recordAccessOk(snap, nowIso), scan } : { ...snap, scan };
  result.access = result.pages > 0 ? "ok" : null;
  await writeSyncState(admin, input.clientId, MERCHANT_STATUS_KEY, snap);
  return result;
}

// "Reklamy na produkty bez stanu", step 1: what Google Merchant Center says
// about a shop's products (out of stock, disapproved for Shopping ads),
// matched with where the money or the sales went, as one small snapshot per
// client. Pure and import-free (no "@/", no date library): the unit tests run
// this file directly under Node's type stripping, with fixture API payloads.
// The calls live in merchant-center.ts (Merchant API) and google-ads.ts
// (shopping_performance_view), the cron step in merchant-sync.ts; the alert
// is worded in lib/alerts/merchant-products.ts.
//
// Config and snapshot are kept in report_cache under "sync:" keys
// (sync-state.ts): no migration, service role only, and a reader that can't
// read them simply has nothing to say.
//
// How a scan works, plainly:
// - At its start it takes the traffic signals once: Google Ads cost and
//   clicks per product over the last 7 days, and - for when no campaign
//   reports products - the shop's own sales per product over 14 days.
// - Then it pages through the Merchant Center catalogue (1000 products a
//   page), possibly over several cron runs, and keeps only the products
//   that have a problem AND a signal: a disapproved product nobody buys or
//   clicks is the feed's business, not an alert.
// - A finished scan replaces the snapshot's list; the alert reads that.

// ---- keys and timing ----------------------------------------------------------

/** report_cache keys (sync-state prefixes "sync:"). */
export const MERCHANT_CONFIG_KEY = "merchant-config";
export const MERCHANT_STATUS_KEY = "merchant-status";

/** A finished scan is repeated after this. Stock moves within a day, not within the hour. */
export const SCAN_EVERY_MS = 6 * 3_600_000;
/** A failed access attempt (no access yet, API off) is retried after this. */
export const RETRY_ACCESS_MS = 60 * 60_000;
/** A scan spread over runs restarts when its page token is older than this. */
export const SCAN_MAX_AGE_MS = 3 * 3_600_000;
/** Products per Merchant API page (its maximum). */
export const PAGE_SIZE = 1000;
/** A catalogue bigger than this many pages is judged on what was read. */
export const MAX_PAGES = 60;
/** Ad cost per product: the last N full days. */
export const ADS_DAYS = 7;
/** Shop / GA4 sales per product: the last N full days (fallback signal). */
export const SALES_DAYS = 14;
/** Products with a signal kept during a scan (the rest only counted). */
export const MAX_SCAN_PROBLEMS = 500;
/** Products stored in the finished snapshot (the alert names three). */
export const MAX_ITEMS = 30;
/** Signal entries kept per source (the products with the most cost / sales). */
export const MAX_SIGNAL_ITEMS = 1500;

// ---- small helpers ------------------------------------------------------------

const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Offer ids are matched without case: Google Ads reports product item ids in lower case. */
export const offerKey = (id: string) => id.trim().toLowerCase();

/** Product names as people type them: case, punctuation and spacing don't matter. */
export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isDue(iso: string | null | undefined, maxAgeMs: number, nowMs: number): boolean {
  if (!iso) return true;
  const t = Date.parse(iso);
  return !Number.isFinite(t) || nowMs - t > maxAgeMs;
}

// ---- config -------------------------------------------------------------------

export interface MerchantConfig {
  /** The shop's Merchant Center account id (digits). */
  merchantId: string;
  savedAt: string;
  savedBy: string | null;
}

/**
 * A Merchant Center account id from what the agency typed: digits only
 * (spaces and dashes dropped). Null when it can't be one.
 */
export function normalizeMerchantId(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s || /[^\d\s-]/.test(s)) return null;
  const digits = s.replace(/\D/g, "");
  return digits.length >= 5 && digits.length <= 20 ? digits : null;
}

export function readMerchantConfig(v: unknown): MerchantConfig | null {
  if (!isObj(v)) return null;
  const merchantId = normalizeMerchantId(v.merchantId);
  if (!merchantId) return null;
  return { merchantId, savedAt: str(v.savedAt) ?? "", savedBy: str(v.savedBy) };
}

// ---- Merchant API products ------------------------------------------------------

/**
 * Why Google disapproved a product, as a topic the alert can say in plain
 * Polish ("niezgodna cena"). From the issue code and attribute, which are
 * stable across languages (the descriptions are not).
 */
export type IssueTopic =
  | "price"
  | "availability"
  | "image"
  | "landing_page"
  | "identifier"
  | "shipping"
  | "policy"
  | "data"
  | "other";

export function issueTopic(code: unknown, attribute: unknown): IssueTopic {
  const c = `${String(code ?? "")} ${String(attribute ?? "")}`.toLowerCase();
  if (/availability|out_of_stock|stock/.test(c)) return "availability";
  if (/price|sale_price/.test(c)) return "price";
  if (/image/.test(c)) return "image";
  if (/landing|link|url|page_|crawl|redirect|mobile/.test(c)) return "landing_page";
  if (/gtin|mpn|identifier|brand/.test(c)) return "identifier";
  if (/shipping|delivery|tax/.test(c)) return "shipping";
  if (/policy|prohibited|restricted|adult|alcohol|healthcare|weapon|counterfeit|trademark|unsupported|misrepresent/.test(c)) {
    return "policy";
  }
  if (/title|description|category|missing|invalid|attribute|length|condition|size|color|gender|age/.test(c)) return "data";
  return "other";
}

/** One product variant (one feed label / language) as the scan needs it. */
export interface MerchantOffer {
  offerId: string;
  title: string | null;
  link: string | null;
  outOfStock: boolean;
  /** Not shown in Shopping ads in any country it targets. */
  disapproved: boolean;
  topics: IssueTopic[];
  /** Google's own issue descriptions, for the agency. */
  reasons: string[];
  /** Local inventory only: not what online Shopping ads show. */
  local: boolean;
}

/** Reporting contexts that mean "this product shows in ads". */
const ADS_CONTEXTS = new Set(["SHOPPING_ADS", "SHOPPING", "DISPLAY_ADS", "DEMAND_GEN_ADS", "VIDEO_ADS"]);
const SHOPPING_CONTEXTS = new Set(["SHOPPING_ADS", "SHOPPING"]);

/** "out of stock", "OUT_OF_STOCK", "out-of-stock" -> true. */
export function isOutOfStock(availability: unknown): boolean {
  return String(availability ?? "").toLowerCase().replace(/[\s_-]+/g, "") === "outofstock";
}

const contextOf = (v: unknown) => String(v ?? "").toUpperCase().replace(/[\s-]+/g, "_");

/**
 * Disapproved for Shopping ads: a Shopping destination that is disapproved
 * everywhere it targets (no approved or pending country). Merchant API v1 /
 * v1beta give country lists; the Content API gave a status word. A product
 * approved in one country and disapproved in another still runs: not counted.
 */
function shoppingDisapproved(status: Record<string, unknown>): boolean | null {
  let seen = false;
  for (const raw of list(status.destinationStatuses)) {
    if (!isObj(raw)) continue;
    const ctx = contextOf(raw.reportingContext ?? raw.destination);
    if (!SHOPPING_CONTEXTS.has(ctx)) continue;
    seen = true;
    const word = String(raw.status ?? "").toLowerCase();
    if (word) {
      if (word === "disapproved") return true;
      continue;
    }
    const disapproved = list(raw.disapprovedCountries).length;
    const approved = list(raw.approvedCountries).length;
    const pending = list(raw.pendingCountries).length;
    if (disapproved > 0 && approved === 0 && pending === 0) return true;
  }
  return seen ? false : null;
}

/** One product of a products.list page (Merchant API v1, v1beta). Null when it has no offer id. */
export function parseMerchantProduct(raw: unknown): MerchantOffer | null {
  if (!isObj(raw)) return null;
  const offerId = str(raw.offerId)?.trim();
  if (!offerId) return null;
  // v1: productAttributes; v1beta: attributes.
  const attrs = isObj(raw.productAttributes) ? raw.productAttributes : isObj(raw.attributes) ? raw.attributes : {};
  const status = isObj(raw.productStatus) ? raw.productStatus : {};

  const topics = new Set<IssueTopic>();
  const reasons: string[] = [];
  let issueDisapproved = false;
  for (const i of list(status.itemLevelIssues)) {
    if (!isObj(i)) continue;
    const severity = String(i.severity ?? i.servability ?? "").toUpperCase();
    if (severity !== "DISAPPROVED") continue;
    const ctx = i.reportingContext ?? i.destination;
    // An issue for free listings only doesn't touch the ads.
    if (ctx && !ADS_CONTEXTS.has(contextOf(ctx))) continue;
    issueDisapproved = true;
    topics.add(issueTopic(i.code, i.attribute ?? i.attributeName));
    const text = str(i.description) ?? str(i.code);
    if (text && reasons.length < 3) {
      const attr = str(i.attribute ?? i.attributeName);
      const line = cut(attr && !text.includes(`[${attr}]`) ? `${text} [${attr}]` : text, 100);
      if (!reasons.includes(line)) reasons.push(line);
    }
  }
  // Destination statuses decide; issues only when a product has none.
  const disapproved = shoppingDisapproved(status) ?? issueDisapproved;

  return {
    offerId,
    title: str(attrs.title)?.trim() ?? null,
    link: str(attrs.link)?.trim() ?? null,
    outOfStock: isOutOfStock(attrs.availability),
    disapproved,
    topics: disapproved ? [...topics] : [],
    reasons: disapproved ? reasons : [],
    local: String(raw.channel ?? "").toUpperCase() === "LOCAL" || raw.legacyLocal === true,
  };
}

/** A products.list page: its offers and the next page's token (null = last page). */
export function parseMerchantPage(body: unknown): { offers: MerchantOffer[]; nextPageToken: string | null } {
  const b = isObj(body) ? body : {};
  const offers = list(b.products)
    .map(parseMerchantProduct)
    .filter((o): o is MerchantOffer => o !== null);
  return { offers, nextPageToken: str(b.nextPageToken) };
}

// ---- access problems ------------------------------------------------------------

/**
 * - ok: the service account reads the account's products;
 * - denied: it isn't a user of that Merchant Center (the usual first state);
 * - not_found: no such account (a typo, or an advanced account's own id);
 * - api_disabled: Merchant API is off in the service account's Cloud project;
 * - not_registered: the Cloud project isn't registered with the account
 *   (Merchant API's developer registration);
 * - no_key / key_invalid: the service-account key in env is missing or dead;
 * - error: anything passing (timeouts, 5xx, throttling) - says nothing about access.
 */
export type MerchantAccess =
  | "ok"
  | "denied"
  | "not_found"
  | "api_disabled"
  | "not_registered"
  | "no_key"
  | "key_invalid"
  | "error";

export interface MerchantFailure {
  access: MerchantAccess;
  /** Passing trouble: retry later, keep what is known. */
  transient: boolean;
  /** The page token of a resumed scan was refused: start over. */
  badPageToken: boolean;
  /** Google's own words, for the agency. */
  detail: string;
}

/** A Google API error body -> its message, status and ErrorInfo reasons in one line. */
function errorText(body: unknown, status: number): { text: string; reasons: string[]; googleStatus: string } {
  const error = isObj(body) && isObj(body.error) ? body.error : null;
  if (!error) {
    const raw = typeof body === "string" ? body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "";
    return { text: raw ? cut(raw, 200) : `HTTP ${status}`, reasons: [], googleStatus: "" };
  }
  const reasons: string[] = [];
  for (const d of list(error.details)) {
    if (isObj(d) && typeof d.reason === "string") reasons.push(d.reason);
  }
  const googleStatus = str(error.status) ?? "";
  const message = str(error.message) ?? `HTTP ${status}`;
  return { text: cut(googleStatus ? `${googleStatus}: ${message}` : message, 300), reasons, googleStatus };
}

/** What a failed Merchant API answer means for access. */
export function classifyMerchantError(status: number, body: unknown): MerchantFailure {
  const { text, reasons, googleStatus } = errorText(body, status);
  const m = text.toLowerCase();
  const base = { transient: false, badPageToken: false, detail: text };
  if (reasons.includes("SERVICE_DISABLED") || /has not been used in project|api has been disabled|accessnotconfigured/.test(m)) {
    return { ...base, access: "api_disabled" };
  }
  if (/not registered|register(ed)? (the|your) (gcp|google cloud)|developer registration|registergcp/.test(m)) {
    return { ...base, access: "not_registered" };
  }
  if (status === 400 && /page.?token/.test(m)) {
    return { ...base, access: "error", transient: true, badPageToken: true };
  }
  if (status === 401 || googleStatus === "UNAUTHENTICATED") return { ...base, access: "key_invalid" };
  if (status === 403 || googleStatus === "PERMISSION_DENIED") return { ...base, access: "denied" };
  if (status === 404 || googleStatus === "NOT_FOUND") return { ...base, access: "not_found" };
  // A malformed account id reads as INVALID_ARGUMENT on the parent.
  if (status === 400 && /account|parent|merchant/.test(m)) return { ...base, access: "not_found" };
  return { ...base, access: "error", transient: true };
}

/** "Brak dostępu – dodaj konto serwisowe w Merchant Center" and friends, for the agency. */
export function merchantAccessMessage(
  access: MerchantAccess,
  ctx: { projectId?: string | null; envVar?: string | null } = {}
): string {
  const project = ctx.projectId ? ` ${ctx.projectId}` : "";
  switch (access) {
    case "ok":
      return "Działa - konto serwisowe widzi produkty w Merchant Center.";
    case "denied":
      return "Brak dostępu – dodaj konto serwisowe w Merchant Center (kroki poniżej).";
    case "not_found":
      return "Merchant Center nie zna tego ID albo konto serwisowe go nie widzi. Sprawdź ID: to liczba w prawym górnym rogu Merchant Center, przy nazwie sklepu (ID sklepu, nie konta zaawansowanego).";
    case "api_disabled":
      return `Merchant API jest wyłączone w projekcie Google Cloud${project}. console.cloud.google.com → Interfejsy API i usługi → Biblioteka → „Merchant API” → Włącz. Działa po kilku minutach.`;
    case "not_registered":
      return `Projekt Google Cloud${project} nie jest jeszcze zarejestrowany w tym Merchant Center (wymóg Merchant API). Administrator Merchant Center rejestruje go raz (Merchant API → rejestracja dewelopera); potem spróbuj ponownie za ok. 5 minut.`;
    case "no_key":
      return `Brak klucza konta serwisowego na serwerze (${ctx.envVar ?? "GOOGLE_ADS_SERVICE_ACCOUNT_JSON albo GOOGLE_SERVICE_ACCOUNT_JSON"} na Vercelu).`;
    case "key_invalid":
      return `Klucz konta serwisowego jest nieważny - wygeneruj nowy klucz JSON i podmień ${ctx.envVar ?? "zmienną z kluczem"} na Vercelu.`;
    case "error":
    default:
      return "Merchant Center nie odpowiedział - spróbujemy przy następnej synchronizacji.";
  }
}

// ---- traffic signals ----------------------------------------------------------------

export interface SignalEntry {
  /** Grosze: ad cost (ads) or sales (sales). */
  value: number;
  /** Clicks (ads) or units / orders (sales). */
  count: number;
}

export interface AdsSignal {
  /** ok: rows came back; none: no campaign reports products; failed: no answer. */
  status: "ok" | "none" | "failed";
  from: string;
  to: string;
  /** Grosze over every product with cost (the share's base). */
  total: number;
  /** offerKey -> cost and clicks. */
  byItem: Record<string, SignalEntry>;
}

export interface SalesSignal {
  status: "ok" | "none" | "failed";
  /** Where the numbers come from: the shop's own feed or GA4 items. */
  source: "shop" | "ga4" | null;
  from: string;
  to: string;
  total: number;
  /** offerKey (GA4 item id) -> sales. */
  byId: Record<string, SignalEntry>;
  /** nameKey (product name) -> sales. */
  byName: Record<string, SignalEntry>;
}

export interface TrafficSignals {
  ads: AdsSignal;
  sales: SalesSignal | null;
}

/** Keep the `max` biggest entries (by value) of a map. */
function topEntries(map: Map<string, SignalEntry>, max: number): Record<string, SignalEntry> {
  return Object.fromEntries(
    [...map.entries()]
      .filter(([, e]) => e.value > 0 || e.count > 0)
      .sort((a, b) => b[1].value - a[1].value || b[1].count - a[1].count)
      .slice(0, max)
  );
}

/**
 * shopping_performance_view rows (google-ads-api shape: segments / metrics
 * objects) of one Google Ads account -> cost (grosze, at `rate` to PLN) and
 * clicks per product. Rows of other Merchant Center accounts are dropped
 * when any row belongs to `merchantId` (an Ads account can sell from two).
 */
export function shoppingCostsFromRows(
  rows: unknown,
  merchantId: string | null,
  rate: number
): Map<string, SignalEntry> {
  const parsed = list(rows).flatMap((r) => {
    if (!isObj(r)) return [];
    const seg = isObj(r.segments) ? r.segments : {};
    const met = isObj(r.metrics) ? r.metrics : {};
    const id = str(seg.product_item_id ?? seg.productItemId);
    if (!id) return [];
    return [
      {
        key: offerKey(id),
        merchant: str(seg.product_merchant_id ?? seg.productMerchantId),
        costMicros: num(met.cost_micros ?? met.costMicros),
        clicks: num(met.clicks),
      },
    ];
  });
  const ours = merchantId ? parsed.filter((p) => p.merchant === merchantId) : [];
  const use = ours.length ? ours : parsed;
  const out = new Map<string, SignalEntry>();
  for (const p of use) {
    const e = out.get(p.key) ?? { value: 0, count: 0 };
    e.value += Math.round((p.costMicros * rate) / 10_000);
    e.count += p.clicks;
    out.set(p.key, e);
  }
  return out;
}

/** Per-account cost maps (each already in grosze) -> the ads signal. */
export function buildAdsSignal(
  perAccount: ReadonlyArray<Map<string, SignalEntry> | null>,
  window: { from: string; to: string }
): AdsSignal {
  const answered = perAccount.filter((m): m is Map<string, SignalEntry> => m !== null);
  const merged = new Map<string, SignalEntry>();
  for (const m of answered) {
    for (const [k, e] of m) {
      const cur = merged.get(k) ?? { value: 0, count: 0 };
      cur.value += e.value;
      cur.count += e.count;
      merged.set(k, cur);
    }
  }
  const total = [...merged.values()].reduce((s, e) => s + e.value, 0);
  return {
    status: answered.length === 0 ? (perAccount.length ? "failed" : "none") : merged.size ? "ok" : "none",
    ...window,
    total,
    byItem: topEntries(merged, MAX_SIGNAL_ITEMS),
  };
}

/**
 * The shop's sales per product: its own feed (shop_sales_daily: product
 * name, orders, grosze) when it has product rows, else GA4 items
 * (ga4_items_daily: item id and name, units, grosze). Null inputs = that
 * source unreadable.
 */
export function buildSalesSignal(
  shopRows: ReadonlyArray<Record<string, unknown>> | null,
  ga4Rows: ReadonlyArray<Record<string, unknown>> | null,
  window: { from: string; to: string }
): SalesSignal {
  const empty = { ...window, total: 0, byId: {}, byName: {} };
  const shop = (shopRows ?? []).filter((r) => str(r.product));
  if (shop.length) {
    const byName = new Map<string, SignalEntry>();
    let total = 0;
    for (const r of shop) {
      const key = nameKey(String(r.product));
      if (!key) continue;
      const value = num(r.revenue_minor_units);
      const e = byName.get(key) ?? { value: 0, count: 0 };
      e.value += value;
      e.count += num(r.orders);
      byName.set(key, e);
      total += value;
    }
    return { status: "ok", source: "shop", ...window, total, byId: {}, byName: topEntries(byName, MAX_SIGNAL_ITEMS) };
  }
  const ga4 = ga4Rows ?? [];
  if (ga4.length) {
    const byId = new Map<string, SignalEntry>();
    const byName = new Map<string, SignalEntry>();
    let total = 0;
    for (const r of ga4) {
      const value = num(r.revenue_minor_units);
      const count = num(r.quantity);
      total += value;
      const id = str(r.item_id);
      if (id) {
        const e = byId.get(offerKey(id)) ?? { value: 0, count: 0 };
        e.value += value;
        e.count += count;
        byId.set(offerKey(id), e);
      }
      const name = str(r.item_name);
      if (name && nameKey(name)) {
        const e = byName.get(nameKey(name)) ?? { value: 0, count: 0 };
        e.value += value;
        e.count += count;
        byName.set(nameKey(name), e);
      }
    }
    return {
      status: "ok",
      source: "ga4",
      ...window,
      total,
      byId: topEntries(byId, MAX_SIGNAL_ITEMS),
      byName: topEntries(byName, MAX_SIGNAL_ITEMS),
    };
  }
  return { status: shopRows === null && ga4Rows === null ? "failed" : "none", source: null, ...empty };
}

// ---- scan -------------------------------------------------------------------------

/** A problem product with its signal (cost from ads, or sales). */
export interface MerchantItem {
  offerId: string;
  title: string | null;
  link: string | null;
  outOfStock: boolean;
  disapproved: boolean;
  topics: IssueTopic[];
  reasons: string[];
  /** Ads: grosze and clicks over ADS_DAYS (null = no ad cost). */
  cost: number | null;
  clicks: number | null;
  /** Sales: grosze and units over SALES_DAYS (null = no sales matched). */
  revenue: number | null;
  units: number | null;
}

export interface MerchantScan {
  startedAt: string;
  /** Next page to ask; null before the first. */
  pageToken: string | null;
  pages: number;
  /** Product variants read. */
  scanned: number;
  outOfStock: number;
  disapproved: number;
  /** offerKey -> problem with a signal. */
  problems: Record<string, MerchantItem>;
  /** Problems with a signal beyond MAX_SCAN_PROBLEMS (counted, not kept). */
  problemsMore: number;
  signals: TrafficSignals;
}

export function startScan(nowIso: string, signals: TrafficSignals): MerchantScan {
  return {
    startedAt: nowIso,
    pageToken: null,
    pages: 0,
    scanned: 0,
    outOfStock: 0,
    disapproved: 0,
    problems: {},
    problemsMore: 0,
    signals,
  };
}

/** The signal a product has: ad cost first, then sales by offer id or name. */
function signalOf(offer: MerchantOffer, signals: TrafficSignals): Pick<MerchantItem, "cost" | "clicks" | "revenue" | "units"> | null {
  const key = offerKey(offer.offerId);
  const ad = signals.ads.byItem[key];
  const sale =
    signals.sales?.byId[key] ?? (offer.title ? signals.sales?.byName[nameKey(offer.title)] : undefined) ?? undefined;
  const hasAd = !!ad && (ad.value > 0 || ad.count > 0);
  const hasSale = !!sale && sale.value > 0;
  if (!hasAd && !hasSale) return null;
  return {
    cost: hasAd ? ad.value : null,
    clicks: hasAd ? ad.count : null,
    revenue: hasSale ? sale.value : null,
    units: hasSale ? sale.count : null,
  };
}

/**
 * One page into the scan (returns a new scan). A product is a problem when
 * one of its online variants is out of stock or disapproved for Shopping
 * ads; variants of one offer id merge (out of stock in one feed counts).
 */
export function addPage(scan: MerchantScan, offers: readonly MerchantOffer[], nextPageToken: string | null): MerchantScan {
  const next: MerchantScan = { ...scan, problems: { ...scan.problems }, pageToken: nextPageToken, pages: scan.pages + 1 };
  for (const o of offers) {
    if (o.local) continue;
    next.scanned += 1;
    if (o.outOfStock) next.outOfStock += 1;
    if (o.disapproved) next.disapproved += 1;
    if (!o.outOfStock && !o.disapproved) continue;
    const key = offerKey(o.offerId);
    const known = next.problems[key];
    if (known) {
      next.problems[key] = {
        ...known,
        title: known.title ?? o.title,
        link: known.link ?? o.link,
        outOfStock: known.outOfStock || o.outOfStock,
        disapproved: known.disapproved || o.disapproved,
        topics: [...new Set([...known.topics, ...o.topics])],
        reasons: [...new Set([...known.reasons, ...o.reasons])].slice(0, 3),
      };
      continue;
    }
    const signal = signalOf(o, scan.signals);
    if (!signal) continue;
    if (Object.keys(next.problems).length >= MAX_SCAN_PROBLEMS) {
      next.problemsMore += 1;
      continue;
    }
    next.problems[key] = {
      offerId: o.offerId,
      title: o.title,
      link: o.link,
      outOfStock: o.outOfStock,
      disapproved: o.disapproved,
      topics: o.topics,
      reasons: o.reasons,
      ...signal,
    };
  }
  return next;
}

/** Whether the scan has read the whole catalogue (or as much as it ever will). */
export function scanComplete(scan: MerchantScan): boolean {
  return (scan.pages > 0 && scan.pageToken === null) || scan.pages >= MAX_PAGES;
}

// ---- snapshot -----------------------------------------------------------------------

export type MerchantBasis = "ads" | "sales" | "none";

export interface MerchantSnapshot {
  v: 1;
  merchantId: string;
  access: MerchantAccess;
  /** Google's words for the last failed attempt, for the agency. */
  accessDetail: string | null;
  /** Last attempt to reach Merchant Center (scan step or "Sprawdź"). */
  triedAt: string | null;
  /** Last finished scan. */
  checkedAt: string | null;
  catalog: { products: number; outOfStock: number; disapproved: number; partial: boolean } | null;
  /** What the items are ranked by: ad cost, else sales, else nothing to say. */
  basis: MerchantBasis;
  /** Grosze over all products: ads over ADS_DAYS, sales over SALES_DAYS. */
  adsTotal: number | null;
  salesTotal: number | null;
  salesSource: "shop" | "ga4" | null;
  /** The ranked problems the alert talks about. */
  items: MerchantItem[];
  /** Problems of the same basis beyond `items`. */
  more: number;
  /** First Warsaw day the current alert was seen (kept while it lasts). */
  since: string | null;
  /** A scan spread over runs, in progress. */
  scan: MerchantScan | null;
}

export function emptySnapshot(merchantId: string): MerchantSnapshot {
  return {
    v: 1,
    merchantId,
    access: "error",
    accessDetail: null,
    triedAt: null,
    checkedAt: null,
    catalog: null,
    basis: "none",
    adsTotal: null,
    salesTotal: null,
    salesSource: null,
    items: [],
    more: 0,
    since: null,
    scan: null,
  };
}

/** A stored snapshot, or null when it isn't one (old shape, someone else's key). */
export function readMerchantSnapshot(v: unknown): MerchantSnapshot | null {
  if (!isObj(v) || v.v !== 1 || !normalizeMerchantId(v.merchantId)) return null;
  const base = emptySnapshot(String(v.merchantId));
  return {
    ...base,
    ...(v as Partial<MerchantSnapshot>),
    items: Array.isArray(v.items) ? (v.items as MerchantItem[]) : [],
    scan: isObj(v.scan) ? (v.scan as unknown as MerchantScan) : null,
  };
}

/** The snapshot `prev` with a finished scan in place (returns a new one). */
export function finishScan(prev: MerchantSnapshot, scan: MerchantScan, today: string, nowIso: string): MerchantSnapshot {
  const all = Object.values(scan.problems);
  const withCost = all.filter((i) => (i.cost ?? 0) > 0 || (i.clicks ?? 0) > 0);
  const withSales = all.filter((i) => (i.revenue ?? 0) > 0);
  const basis: MerchantBasis = withCost.length ? "ads" : withSales.length ? "sales" : "none";
  const ranked =
    basis === "ads"
      ? withCost.sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || (b.clicks ?? 0) - (a.clicks ?? 0))
      : basis === "sales"
        ? withSales.sort((a, b) => (b.revenue ?? 0) - (a.revenue ?? 0) || (b.units ?? 0) - (a.units ?? 0))
        : [];
  const items = ranked.slice(0, MAX_ITEMS);
  // Only the ads count is exact beyond the kept list (problemsMore is mixed).
  const more = ranked.length - items.length + (basis !== "none" ? scan.problemsMore : 0);
  const sales = scan.signals.sales;
  return {
    ...prev,
    access: "ok",
    accessDetail: null,
    triedAt: nowIso,
    checkedAt: nowIso,
    catalog: {
      products: scan.scanned,
      outOfStock: scan.outOfStock,
      disapproved: scan.disapproved,
      partial: scan.pageToken !== null,
    },
    basis,
    adsTotal: scan.signals.ads.status === "ok" ? scan.signals.ads.total : null,
    salesTotal: sales && sales.status === "ok" ? sales.total : null,
    salesSource: sales?.source ?? null,
    items,
    more,
    since: items.length ? (prev.items.length && prev.since && prev.since <= today ? prev.since : today) : null,
    scan: null,
  };
}

/**
 * The snapshot after a failed attempt. An access problem ends any scan and
 * drops the list (what we can't read now isn't news); passing trouble keeps
 * everything for next run, and a refused page token starts the scan over.
 */
export function recordFailure(prev: MerchantSnapshot, failure: MerchantFailure, nowIso: string): MerchantSnapshot {
  if (failure.transient) {
    return { ...prev, triedAt: nowIso, scan: failure.badPageToken ? null : prev.scan };
  }
  return {
    ...prev,
    access: failure.access,
    accessDetail: failure.detail,
    triedAt: nowIso,
    scan: null,
    items: [],
    more: 0,
    since: null,
  };
}

/** The snapshot after "Sprawdź" (or a page) reached the account. */
export function recordAccessOk(prev: MerchantSnapshot, nowIso: string): MerchantSnapshot {
  return { ...prev, access: "ok", accessDetail: null, triedAt: nowIso };
}

/** Whether the cron should work on this client now. */
export function merchantDue(snap: MerchantSnapshot | null, config: MerchantConfig | null, nowMs: number): boolean {
  if (!config) return false;
  if (!snap || snap.merchantId !== config.merchantId) return true;
  if (snap.scan) return true;
  if (snap.access !== "ok") return isDue(snap.triedAt, RETRY_ACCESS_MS, nowMs);
  return isDue(snap.checkedAt, SCAN_EVERY_MS, nowMs);
}

/** A scan to continue (same account, token not too old), else null: start a new one. */
export function resumableScan(snap: MerchantSnapshot | null, merchantId: string, nowMs: number): MerchantScan | null {
  const scan = snap && snap.merchantId === merchantId ? snap.scan : null;
  if (!scan || !scan.pageToken) return null;
  return isDue(scan.startedAt, SCAN_MAX_AGE_MS, nowMs) ? null : scan;
}

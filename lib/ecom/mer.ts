// MER and "Co mówią platformy, a co sklep" for a shop's Przegląd. Pure and
// import-free (no "@/", no date library): the unit tests run this file
// directly under Node's type stripping. The page passes the numbers the KPI
// tiles already show (lib/dashboard/metrics: GA4 sales and orders, ads_daily
// spend) and the platforms' own purchase claims (lib/ecom/mer-data.ts,
// one cached ads_daily read); this turns them into the card's sentences.
//
// The method, plainly:
// - MER = the shop's sales / ALL ad spend (Meta + Google + TikTok), from the
//   same source as the tiles (GA4 e-commerce). It is the "Zwrot z reklam"
//   tile's number on purpose: the card says it in words and sets it against
//   what the platforms claim, so the two must never disagree.
// - Each platform counts an order as its own when the buyer saw or clicked
//   its ad; a buyer who met both counts twice. So the platforms' purchases
//   (Meta purchase actions, Google PURCHASE-category conversions, as the
//   syncs store them in ads_daily.raw_data) are summed and compared with the
//   orders the shop really had: by value when both platforms report it, by
//   count otherwise, and not at all when neither is known.
// - Shops only. Engagement clients never see sales, MER or ROAS: every entry
//   point returns null for them, whatever numbers come in.

/** Same thin-base cut-off as the tiles (story.ts MIN_BASE.orders). */
export const MIN_PREV_ORDERS = 10;
/** Fewer orders than this and one big basket decides the comparison. */
export const MIN_ORDERS_TO_COMPARE = 10;
/**
 * Platforms book a purchase on the day of the ad contact, the shop on the
 * day of the order: over less than a week the two calendars don't line up.
 */
export const MIN_CLAIM_DAYS = 7;
/** Longer windows would re-read months of raw ad rows on every sync. */
export const MAX_CLAIM_DAYS = 93;
/**
 * Share of a platform's spend whose rows must carry purchase numbers. Rows
 * synced before the client became a shop lack them until the sync re-pulls
 * those days; a mostly unknown period would undercount the claim.
 */
export const MIN_CLAIM_COVERAGE = 0.95;
/** Claims this far over the shop's own numbers point at lost GA4 orders too. */
export const GA4_GAP_HINT_SHARE = 2;

export type Tone = "good" | "bad" | "flat";
export type ClaimPlatform = "meta" | "google";

/** A period-over-period number, as lib/dashboard/metrics Kpi has it. */
export interface KpiLike {
  value: number;
  previous: number;
  deltaPercent: number | null;
}

/** One ads_daily row as the claims read selects it. */
export interface PlatformClaimRow {
  provider: string;
  /** Grosze. */
  spend: unknown;
  /** raw_data->purchases: Meta purchase actions / Google purchase conversions. */
  purchases: unknown;
  /** raw_data->purchase_value: PLN, major units. */
  purchaseValue: unknown;
  /** raw_data->>purchase_source (Google): "purchase" = PURCHASE category only. */
  purchaseSource: unknown;
}

export interface PlatformClaimTotals {
  /** All of the platform's spend in the period (grosze). */
  spend: number;
  /** Spend on rows whose purchase numbers are known (grosze). */
  knownSpend: number;
  /** Purchases the platform attributes to its ads, on the known rows. */
  purchases: number;
  /** Their value (grosze). */
  value: number;
}

export type PlatformClaims = Record<ClaimPlatform, PlatformClaimTotals>;

const LABEL: Record<ClaimPlatform, string> = { meta: "Meta", google: "Google" };
/** Genitive / accusative, for "panelu Mety", "porównujemy tylko Metę". */
const LABEL_GEN: Record<ClaimPlatform, string> = { meta: "Mety", google: "Google" };
const LABEL_ACC: Record<ClaimPlatform, string> = { meta: "Metę", google: "Google" };

const num = (v: unknown): number => {
  if (v === null || v === undefined || v === "") return Number.NaN;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : Number.NaN;
};
const orZero = (v: unknown) => {
  const n = num(v);
  return Number.isNaN(n) ? 0 : n;
};

const emptyTotals = (): PlatformClaimTotals => ({ spend: 0, knownSpend: 0, purchases: 0, value: 0 });

/**
 * Sums the claims rows per platform. A Meta row is known when the sync
 * stored its purchases (shops and seasonal clients only; a missing key marks
 * the day for re-pull). A Google row only when the sync could tell purchase
 * conversions apart (purchase_source "purchase"): otherwise its "purchases"
 * are every primary conversion, which is no claim on the shop's orders.
 */
export function sumPlatformClaims(rows: readonly PlatformClaimRow[]): PlatformClaims {
  const out: PlatformClaims = { meta: emptyTotals(), google: emptyTotals() };
  for (const r of rows) {
    const key: ClaimPlatform | null = r.provider === "meta_ads" ? "meta" : r.provider === "google_ads" ? "google" : null;
    if (!key) continue;
    const t = out[key];
    const spend = Math.max(0, orZero(r.spend));
    t.spend += spend;
    const purchases = num(r.purchases);
    const known = key === "meta" ? !Number.isNaN(purchases) : r.purchaseSource === "purchase";
    if (!known) continue;
    t.knownSpend += spend;
    t.purchases += Math.max(0, orZero(purchases));
    t.value += Math.max(0, Math.round(orZero(r.purchaseValue) * 100));
  }
  // Google's data-driven attribution hands out fractions of a purchase.
  for (const t of Object.values(out)) t.purchases = Math.round(t.purchases * 100) / 100;
  return out;
}

export interface MerInput {
  /** clients.client_type === "ecommerce". Everyone else: no card, ever. */
  shop: boolean;
  /** The selected period, "YYYY-MM-DD" inclusive. */
  start: string;
  end: string;
  /** The shop's sales in grosze (DashboardData.ecommerce.revenueMinorUnits). */
  revenue: KpiLike;
  /** The shop's orders (DashboardData.ecommerce.transactions). */
  orders: KpiLike;
  /**
   * Sales / all ad spend, x100 (DashboardData.ecommerce.roas) - the tile's
   * number, finished days compared when the period ends today.
   */
  mer: KpiLike;
  /** All ad spend in grosze: Meta + Google + TikTok (kpis.spendMinorUnits). */
  spend: number;
  split: { meta: number; google: number; tiktok: number };
  /** False when the history doesn't reach the comparison period. */
  comparable: boolean;
  /** Null = not read (window, failed read): the card shows MER alone. */
  claims: PlatformClaims | null;
}

export interface MerChange {
  /** Rounded percent, signed. */
  pct: number;
  /** "o 12% więcej niż wcześniej". */
  text: string;
  tone: Tone;
}

export interface ClaimShare {
  key: ClaimPlatform;
  label: string;
  /** Share of the shop's sales (or orders) the platform claims; 1 = 100%. */
  share: number;
  /** Printed percent; the parts add up to the printed total. */
  pctText: string;
  /** "41 200 zł" or "123 zamówienia" - what the platform claims. */
  claimedText: string;
}

export interface ClaimsView {
  /** "sales": purchase value vs the shop's sales; "orders": counts. */
  basis: "sales" | "orders";
  platforms: ClaimShare[];
  /** Sum of the shares; over 1 = more than the shop had. */
  total: number;
  totalText: string;
  /** "Meta i Google razem przypisują sobie 140% sprzedaży, którą sklep naprawdę miał." */
  headline: string;
  /** Why: each platform counts the same order as its own. */
  explain: string;
  /** What that means for decisions, one sentence. */
  decision: string;
  /** The same rule, spelled out (behind "Jak to liczymy"). */
  decisionMore: string;
  /** Each platform's own return per 1 zł next to MER (sales basis only). */
  roasLine: string | null;
  /**
   * What changes how the headline reads, shown with it: a platform left out
   * for patchy data, claims so far over the shop that GA4 is probably
   * losing orders.
   */
  caveats: string[];
  /** Smaller print behind "Jak to liczymy" (counts instead of value). */
  notes: string[];
  /** Where the numbers come from. */
  method: string;
}

export interface MerView {
  /** Złoty of sales per 1 zł of ads (the tile's rounding). */
  mer: number;
  /** "6,24 zł" */
  merText: string;
  /** "Każda złotówka na reklamy dała" + merText + "sprzedaży w sklepie." */
  lead: string;
  tail: string;
  sentence: string;
  change: MerChange | null;
  /** "wcześniej 5,57 zł" when the change is shown. */
  previousText: string | null;
  /** "84 300 zł sprzedaży ÷ 13 510 zł na wszystkie reklamy (Meta, Google i TikTok)" */
  formula: string;
  claims: ClaimsView | null;
  /** Why there is no comparison, when the reason is worth a line. */
  claimsNote: string | null;
  /** Without the comparison: why MER and not the platforms' own return. */
  why: string | null;
}

// ---------------------------------------------------------------- formatting

/** Thousands with a non-breaking space (pl-PL leaves 4 digits ungrouped). */
function group(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}${String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}`;
}
const plnWhole = (grosze: number) => `${group(grosze / 100)}\u00a0zł`;
/** "6,24 zł", "7,10 zł": złoty and grosze, as money reads. */
const zl2 = (v: number) =>
  `${v.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0zł`;

function plPlural(n: number, one: string, few: string, many: string): string {
  const i = Math.round(Math.abs(n));
  if (i === 1) return one;
  const last = i % 10;
  const lastTwo = i % 100;
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
}
const ordersText = (n: number) => {
  const r = Math.round(n);
  return `${group(r)}\u00a0${plPlural(r, "zamówienie", "zamówienia", "zamówień")}`;
};

/** "Meta, Google i TikTok" */
function listPL(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} i ${items[items.length - 1]}`;
}

/**
 * Rounds shares to whole percents that add up to the rounded total (largest
 * remainder): "Meta 82% · Google 59%" under "140%" reads as a typo.
 */
export function roundShares(shares: readonly number[]): { parts: number[]; total: number } {
  const pcts = shares.map((s) => s * 100);
  const total = Math.round(pcts.reduce((a, b) => a + b, 0));
  const parts = pcts.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = pcts
    .map((p, i) => ({ i, rem: p - Math.floor(p) }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) parts[order[k].i] += 1;
  return { parts, total };
}

const DAY_MS = 86_400_000;
/** Days in [start, end], inclusive. */
export function periodDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
}

// ---------------------------------------------------------------- the view

/** Whether a shop has a MER worth stating: sales and ad spend in the period. */
export function merApplies(input: Pick<MerInput, "shop" | "revenue" | "spend" | "mer">): boolean {
  return input.shop && input.revenue.value > 0 && input.spend > 0 && input.mer.value > 0;
}

type ClaimsWindow = "ok" | "short" | "long" | "few-orders";

function claimsWindow(input: MerInput): ClaimsWindow {
  const days = periodDays(input.start, input.end);
  if (days < MIN_CLAIM_DAYS) return "short";
  if (days > MAX_CLAIM_DAYS) return "long";
  if (input.orders.value < MIN_ORDERS_TO_COMPARE) return "few-orders";
  return "ok";
}

/** Whether the page should read the platforms' claims for this period at all. */
export function merWantsClaims(input: MerInput): boolean {
  return merApplies(input) && claimsWindow(input) === "ok";
}

const CLAIMS_NOTE: Record<Exclude<ClaimsWindow, "ok">, string> = {
  short:
    "Z tym, co podają Meta i Google, porównujemy okresy od 7 dni: platformy liczą zakup w dniu kontaktu z reklamą, sklep w dniu zamówienia.",
  long: "Z tym, co podają Meta i Google, porównujemy okresy do 3 miesięcy.",
  "few-orders": "Za mało zamówień w tym okresie, żeby uczciwie porównać je z tym, co podają Meta i Google.",
};

function merChange(input: MerInput): MerChange | null {
  const d = input.mer.deltaPercent;
  if (!input.comparable || input.orders.previous < MIN_PREV_ORDERS || input.mer.previous <= 0) return null;
  if (d === null || !Number.isFinite(d)) return null;
  const r = Math.round(Math.abs(d));
  if (r < 3) return { pct: Math.round(d), text: "podobnie jak wcześniej", tone: "flat" };
  const up = d > 0;
  return { pct: Math.round(d), text: `o ${r}% ${up ? "więcej" : "mniej"} niż wcześniej`, tone: up ? "good" : "bad" };
}

function buildClaims(input: MerInput, mer: number): ClaimsView | null {
  const claims = input.claims;
  if (!claims || claimsWindow(input) !== "ok") return null;

  const active = (["meta", "google"] as const).filter((k) => claims[k].spend > 0);
  const known = active.filter((k) => claims[k].knownSpend / claims[k].spend >= MIN_CLAIM_COVERAGE);
  const left = active.filter((k) => !known.includes(k));
  if (known.length === 0) return null;
  // Nothing claimed at all is a tracking question (Witryna's audit), not
  // double counting.
  if (known.every((k) => claims[k].purchases <= 0 && claims[k].value <= 0)) return null;

  // Value only when every platform that claims purchases also put a value
  // on them: a pixel firing "purchase" without a value would read as 0 zł.
  const valued = known.every((k) => claims[k].purchases <= 0 || claims[k].value > 0);
  const basis: ClaimsView["basis"] = valued && input.revenue.value > 0 ? "sales" : "orders";
  const base = basis === "sales" ? input.revenue.value : input.orders.value;
  if (base <= 0) return null;

  const claimed = known.map((k) => (basis === "sales" ? claims[k].value : claims[k].purchases));
  const shares = claimed.map((c) => c / base);
  const total = shares.reduce((a, b) => a + b, 0);
  const rounded = roundShares(shares);
  const platforms: ClaimShare[] = known.map((k, i) => ({
    key: k,
    label: LABEL[k],
    share: shares[i],
    pctText: `${rounded.parts[i]}%`,
    claimedText: basis === "sales" ? plnWhole(claimed[i]) : ordersText(claimed[i]),
  }));
  const totalText = `${rounded.total}%`;
  const both = known.length === 2;
  const what = basis === "sales" ? "sprzedaży, którą" : "zamówień, które";
  const headline = both
    ? `Meta i Google razem przypisują sobie ${totalText} ${what} sklep naprawdę miał.`
    : `${LABEL[known[0]]} przypisuje sobie ${totalText} ${what} sklep naprawdę miał.`;

  // Over 100% only when the printed figure says so: "100%" from 100.4%
  // must not read "więcej, niż sklep w ogóle sprzedał".
  const over = rounded.total > 100;
  const more = basis === "sales" ? "To więcej, niż sklep w ogóle sprzedał." : "To więcej zamówień, niż sklep w ogóle miał.";
  const explain = both
    ? `${over ? `${more} ` : ""}Każda platforma uznaje zamówienie za swoje, gdy klient widział lub kliknął jej reklamę - a kto widział reklamy obu, tego zamówienie liczą obie.${
        over ? "" : " Reklamy przyniosły więc mniej, niż wychodzi z dodania obu paneli."
      }`
    : `${over ? `${more} ` : ""}${LABEL[known[0]]} uznaje za swoje każde zamówienie klienta, który widział lub kliknął reklamę na tej platformie - także takie, które i tak by się odbyło.`;

  // Stands on its own: the card shows it next to MER, away from `explain`.
  const decision = both
    ? "Wyników z paneli Mety i Google nie dodajemy do siebie, a budżet oceniamy po MER."
    : `Budżet oceniamy po MER, a nie po wyniku z panelu ${LABEL_GEN[known[0]]}.`;
  const decisionMore =
    "Jeśli po dołożeniu pieniędzy MER się trzyma, reklamy naprawdę sprzedają; jeśli spada, kolejne złotówki dają coraz mniej. Zwrot podawany przez same platformy służy nam do porównywania kampanii w obrębie jednej platformy.";

  let roasLine: string | null = null;
  if (basis === "sales") {
    const own = known
      .filter((k) => claims[k].spend > 0)
      .map((k) => ({ k, roas: claims[k].value / claims[k].spend }));
    if (own.length > 0) {
      const parts = own.map((o, i) =>
        i === 0 ? `${LABEL[o.k]} pokazuje zwrot ${zl2(o.roas)} z każdej złotówki` : `${LABEL[o.k]} ${zl2(o.roas)}`
      );
      roasLine = `W ${own.length > 1 ? "swoich panelach" : "swoim panelu"} ${parts.join(", a ")}. Licząc całą sprzedaż sklepu i wszystkie reklamy, wychodzi ${zl2(mer)}.`;
    }
  }

  const caveats: string[] = [];
  const notes: string[] = [];
  if (left.length > 0) {
    caveats.push(
      `Dla ${listPL(left.map((k) => LABEL_GEN[k]))} nie mamy zakupów za cały ten okres, więc porównujemy tylko ${listPL(
        known.map((k) => LABEL_ACC[k])
      )}.`
    );
  }
  if (basis === "orders") {
    notes.push("Platformy nie podały wartości zakupów, więc porównujemy liczbę zamówień.");
  }
  if (total >= GA4_GAP_HINT_SHARE) {
    caveats.push(
      "Tak duża różnica bywa też znakiem, że Google Analytics nie widzi części zamówień - sprawdzi to audyt mierzenia na stronie Witryna."
    );
  }
  const method = `Sprzedaż i zamówienia sklepu według Google Analytics, tak jak w kafelkach wyżej. Po stronie platform: zakupy, które ${
    both ? "Meta i Google przypisały" : `${LABEL[known[0]]} ${known[0] === "meta" ? "przypisała" : "przypisał"}`
  } swoim reklamom w tym okresie (w dniu kontaktu z reklamą).`;

  return {
    basis,
    platforms,
    total,
    totalText,
    headline,
    explain,
    decision,
    decisionMore,
    roasLine,
    caveats,
    notes,
    method,
  };
}

/**
 * The card for one period, or null: not a shop, no sales or no ad spend in
 * the period (nothing to divide). Without `claims` (not read yet, window out
 * of range, nothing known) it is MER alone.
 */
export function buildMerView(input: MerInput): MerView | null {
  if (!merApplies(input)) return null;
  const mer = input.mer.value / 100;
  const merText = zl2(mer);
  const lead = "Każda złotówka na reklamy dała";
  const tail = "sprzedaży w sklepie.";
  const change = merChange(input);
  const platformsWithSpend = [
    input.split.meta > 0 ? "Meta" : null,
    input.split.google > 0 ? "Google" : null,
    input.split.tiktok > 0 ? "TikTok" : null,
  ].filter((p): p is string => p !== null);
  const formula = `${plnWhole(input.revenue.value)} sprzedaży ÷ ${plnWhole(input.spend)} na ${
    platformsWithSpend.length > 1 ? "wszystkie reklamy" : "reklamy"
  }${platformsWithSpend.length > 0 ? ` (${listPL(platformsWithSpend)})` : ""}`;
  const window = claimsWindow(input);
  const claims = buildClaims(input, mer);
  return {
    mer,
    merText,
    lead,
    tail,
    sentence: `${lead} ${merText} ${tail}`,
    change,
    // "podobnie jak wcześniej (wcześniej 7,81 zł)" next to 7,81 zł says nothing.
    previousText:
      change && zl2(input.mer.previous / 100) !== merText ? `wcześniej ${zl2(input.mer.previous / 100)}` : null,
    formula,
    claims,
    claimsNote: window === "ok" ? null : CLAIMS_NOTE[window],
    why: claims
      ? null
      : "Uczciwsza miara niż zwrot podawany przez Metę i Google: każda z nich liczy u siebie także zamówienia, które przypisuje sobie druga.",
  };
}

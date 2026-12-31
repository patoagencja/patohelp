import type { TagScan } from "./detect";

// "Audyt mierzenia", part 2: the verdicts. Takes what the homepage HTML
// showed (detect.ts) and what we already store - GA4 visits and purchases,
// what Meta and Google Ads report, the shop's own orders - plus one GA4
// event list fetched on click, and says in plain Polish what works, what is
// missing and how many purchases the platforms don't see. Pure and
// import-free apart from types (Node type stripping erases `import type`),
// so the unit tests run it directly.
//
// Rules this module keeps:
// - Engagement clients (client_type "engagement") are judged on GA4 visits
//   and key events only - no purchases, revenue or ROAS ever reach them; the
//   caller doesn't even read those numbers for them.
// - "Not in the HTML" is never "missing" while something that can inject
//   tags (GTM, Shopify Web Pixels, server-side tagging) is on the page, and
//   data that flows beats the HTML: GA4 visits arriving prove the GA4 tag
//   works wherever it lives.
// - Meta's purchases are the ones it attributes to its own ads, so fewer
//   than the shop's orders is normal; only "none at all" or "more than the
//   whole shop" (double-counted events) is a finding. GA4 counts every
//   purchase on the site, so GA4 vs the shop is the real leak estimate.

export type CheckStatus = "ok" | "warn" | "bad" | "unknown";
export type CheckId =
  | "ga4-tag"
  | "meta-pixel"
  | "consent"
  | "ga4-sessions"
  | "ga4-key-events"
  | "ga4-purchases"
  | "meta-purchases"
  | "google-conversions";

export interface AuditCheck {
  id: CheckId;
  area: "site" | "data";
  title: string;
  status: CheckStatus;
  /** What we found, one or two sentences. */
  summary: string;
  /** What to do about it (or what to check by hand, for "unknown"). */
  fix: string | null;
  /** Small print: IDs found, numbers behind the verdict. */
  detail: string | null;
}

export interface LeakEstimate {
  /** Days the comparison covers: the window days the shop reported. */
  days: number;
  shopOrders: number;
  ga4Purchases: number | null;
  metaPurchases: number | null;
  googlePurchases: number | null;
  /** Orders GA4 didn't record (0 when it saw all or more). */
  ga4Missing: number | null;
  /** ga4Missing / shopOrders, 0..1. */
  ga4MissingShare: number | null;
  /** The same gap scaled to 30 days. */
  ga4MissingMonthly: number | null;
  /** Meta's attributed purchases / shop orders. */
  metaShare: number | null;
}

export interface AuditResult {
  version: 1;
  checkedAt: string;
  shop: boolean;
  window: { from: string; to: string };
  website: {
    url: string | null;
    finalUrl: string | null;
    /** Why the page couldn't be read (Polish), or null. */
    error: string | null;
    platform: string | null;
    notes: string[];
  };
  checks: AuditCheck[];
  estimate: LeakEstimate | null;
  /** Why there is no estimate, when a shop has none (Polish). */
  estimateNote: string | null;
  headline: string;
  subline: string;
}

export type SiteReading =
  | { kind: "no-url" }
  | { kind: "error"; url: string; message: string }
  | { kind: "ok"; url: string; finalUrl: string; truncated: boolean; scan: TagScan };

export interface Ga4Reading {
  connected: boolean;
  /** Sessions per Warsaw day, window start .. today (days without visits absent). */
  sessionsByDay: Record<string, number>;
  /** Purchases (transactions) per day - shops only, null otherwise. */
  purchasesByDay: Record<string, number> | null;
}

export type KeyEventsReading =
  | { kind: "ok"; events: Array<{ name: string; count: number; keyEvents: number }> }
  | { kind: "not-connected" }
  | { kind: "failed" };

export interface AdsReading {
  connected: boolean;
  /** Window totals: spend in grosze, clicks (Meta: link clicks). */
  spend: number;
  clicks: number;
  /** Shops only: purchases per day (Meta: attributed; Google: purchase conversions). */
  purchasesByDay: Record<string, number> | null;
  /** Google only: false when the rows carry all conversions, not purchases. */
  purchaseLabelled?: boolean;
}

export interface ShopReading {
  /** "none": no feed set up; "silent": a feed exists but sent nothing for the window. */
  feed: "none" | "silent" | "ok";
  /** Placed orders (paid + pay-later) per day the shop reported. */
  ordersByDay: Record<string, number>;
}

export interface AuditInput {
  now: string;
  /** Warsaw "today", yyyy-MM-dd. */
  today: string;
  shop: boolean;
  /** The comparison window (inclusive Warsaw days). */
  window: { from: string; to: string };
  site: SiteReading;
  /** null: the store could not be read. */
  ga4: Ga4Reading | null;
  keyEvents: KeyEventsReading;
  meta: AdsReading | null;
  google: AdsReading | null;
  /** Shops only; null when unreadable or not a shop. */
  shopOrders: ShopReading | null;
}

// ---------------------------------------------------------------------------
// Thresholds. Below them a zero is "too little to judge", not a finding.

/** Visits in the window under which "no purchases in GA4" means nothing. */
export const MIN_SESSIONS_FOR_PURCHASES = 300;
/** Shop orders under which shares are too noisy to quote. */
export const MIN_ORDERS_TO_COMPARE = 15;
/** Ad spend (grosze) and clicks under which "no purchases" means nothing. */
export const MIN_SPEND_FOR_PURCHASES = 200_00;
export const MIN_CLICKS_FOR_PURCHASES = 100;
/** GA4 missing at most this share of orders is normal (blockers, refusals). */
export const GA4_GAP_OK = 0.1;
export const GA4_GAP_BAD = 0.25;
/** A platform claiming over this share of all orders double-counts. */
export const OVERCOUNT = 1.1;
/** Days without a visit, counted back from today, after which GA4 "stopped". */
export const GA4_STALE_DAYS = 3;

// ---------------------------------------------------------------------------
// Small helpers

const DAY_MS = 86_400_000;
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso: string, n: number) => new Date(dayMs(iso) + n * DAY_MS).toISOString().slice(0, 10);

/** Polish plural: 1 zamówienie, 2-4 zamówienia, 5+ zamówień (12-14 too). */
export function plural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n);
  if (abs === 1) return one;
  const tens = abs % 100;
  const units = abs % 10;
  if (units >= 2 && units <= 4 && (tens < 12 || tens > 14)) return few;
  return many;
}

// Same grouping as formatNumberPL (lib/utils.ts): a no-break space every
// three digits, 4-digit numbers included - the rest of the panel does it.
export const num = (n: number) => {
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}${String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}`;
};
const pct = (share: number) => `${Math.round(share * 100)}%`;
const zl = (grosze: number) => `${num(grosze / 100)} zł`;
const ordersText = (n: number) => `${num(n)} ${plural(n, "zamówienie", "zamówienia", "zamówień")}`;
/** "2026-12-07" -> "7.12". */
export const shortDate = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`;

function sumDays(byDay: Record<string, number> | null | undefined, from: string, to: string, only?: ReadonlySet<string>): number {
  let total = 0;
  for (const [day, v] of Object.entries(byDay ?? {})) {
    if (day < from || day > to) continue;
    if (only && !only.has(day)) continue;
    total += Number(v) || 0;
  }
  return total;
}

function lastDayWith(byDay: Record<string, number>): string | null {
  let last: string | null = null;
  for (const [day, v] of Object.entries(byDay)) if ((Number(v) || 0) > 0 && (last === null || day > last)) last = day;
  return last;
}

const listIds = (ids: readonly string[], max = 3) =>
  ids.length > max ? `${ids.slice(0, max).join(", ")} i ${ids.length - max} więcej` : ids.join(", ");

const check = (c: Omit<AuditCheck, "fix" | "detail"> & Partial<Pick<AuditCheck, "fix" | "detail">>): AuditCheck => ({
  fix: null,
  detail: null,
  ...c,
});

// ---------------------------------------------------------------------------
// Website checks

interface Flow {
  /** GA4 recorded visits in the last GA4_STALE_DAYS days. */
  ga4Flows: boolean;
  metaRuns: boolean;
  /** Meta reported purchases in the window (shops). */
  metaSeesPurchases: boolean;
}

function loaderText(scan: TagScan): string | null {
  if (scan.gtmIds.length) return `Google Tag Manager (${listIds(scan.gtmIds, 2)})`;
  if (scan.webPixels) return "aplikacje Shopify (Web Pixels)";
  if (scan.firstPartyTagging) return "tagowanie po stronie serwera";
  return null;
}

function ga4TagCheck(scan: TagScan, flow: Flow, ga4Connected: boolean): AuditCheck {
  const base = { id: "ga4-tag" as const, area: "site" as const, title: "Tag GA4 na stronie" };
  const extras = [
    scan.adsIds.length ? `Google Ads: ${listIds(scan.adsIds)}` : null,
    scan.gtmIds.length ? `GTM: ${listIds(scan.gtmIds)}` : null,
    scan.uaIds.length ? `stary UA: ${listIds(scan.uaIds)}` : null,
  ].filter(Boolean);
  const detail = extras.length ? extras.join(" · ") : null;
  const loader = loaderText(scan);

  if (scan.ga4Ids.length > 1) {
    return check({
      ...base,
      status: "warn",
      summary: `Na stronie są ${scan.ga4Ids.length} różne identyfikatory GA4: ${listIds(scan.ga4Ids)}.`,
      fix: "Zostaw jeden, chyba że to celowe (np. osobna usługa dla innego kraju). Dwa tagi mogą liczyć wizyty i zakupy podwójnie albo wysyłać dane do starej usługi.",
      detail,
    });
  }
  if (scan.ga4Ids.length === 1) {
    return check({ ...base, status: "ok", summary: `Tag GA4 jest w kodzie strony (${scan.ga4Ids[0]}).`, detail });
  }
  if (flow.ga4Flows) {
    return check({
      ...base,
      status: "ok",
      summary: loader
        ? `W kodzie strony nie widać tagu GA4, ale wizyty spływają - tag działa przez ${loader}.`
        : "W kodzie strony nie widać tagu GA4, ale wizyty spływają - tag działa (pewnie przez wtyczkę lub aplikację platformy).",
      detail,
    });
  }
  if (scan.googleTagIds.length) {
    return check({
      ...base,
      status: "unknown",
      summary: `Jest tag Google (${listIds(scan.googleTagIds)}) - zwykle zawiera GA4, ale z panelu nie widać, czy wysyła dane.`,
      fix: ga4Connected
        ? "GA4 nie zapisuje teraz wizyt: sprawdź w Google Tag Manager albo w ustawieniach tagu Google, czy jest w nim usługa GA4."
        : "Połącz GA4 z panelem (zakładka Połączenia) - wtedy sprawdzimy, czy dane spływają.",
      detail,
    });
  }
  if (loader) {
    return check({
      ...base,
      status: "unknown",
      summary: `Nie widać tagu GA4 w kodzie strony - może być w ${loader}.`,
      fix: ga4Connected
        ? "GA4 nie zapisuje teraz wizyt, więc tag pewnie nie działa: sprawdź, czy w kontenerze jest opublikowany tag GA4."
        : "Połącz GA4 z panelem (zakładka Połączenia) - wtedy sprawdzimy, czy dane spływają.",
      detail,
    });
  }
  if (scan.uaIds.length) {
    return check({
      ...base,
      status: "bad",
      summary: `Na stronie jest tylko stary kod Universal Analytics (${listIds(scan.uaIds)}), który nie zbiera danych od lipca 2024.`,
      fix: "Dodaj tag GA4 (G-…) - najlepiej przez Google Tag Manager albo wtyczkę lub aplikację Google w platformie strony.",
      detail,
    });
  }
  return check({
    ...base,
    status: "bad",
    summary: ga4Connected
      ? "Nie widać tagu GA4 ani Google Tag Manager, a GA4 nie zapisuje wizyt."
      : "Nie widać tagu Google Analytics 4 ani Google Tag Manager.",
    fix: "Wklej tag GA4 (G-…) w sekcji <head> każdej podstrony albo dodaj go przez Google Tag Manager lub wtyczkę platformy.",
    detail,
  });
}

function metaPixelCheck(scan: TagScan, flow: Flow, shop: boolean): AuditCheck {
  const base = { id: "meta-pixel" as const, area: "site" as const, title: "Piksel Meta na stronie" };
  const goal = shop ? "zakupy" : "wizyty i kontakty";
  if (scan.metaPixel) {
    const ids = scan.metaPixelIds;
    const many = ids.length > 1;
    return check({
      ...base,
      status: "ok",
      summary: ids.length
        ? many
          ? `Na stronie są ${ids.length} piksele Meta (${listIds(ids)}) - upewnij się, że oba są potrzebne.`
          : `Piksel Meta jest w kodzie strony (ID ${ids[0]}).`
        : "Kod piksela Meta jest w kodzie strony.",
      detail: scan.blockedUntilConsent.meta ? "Piksel uruchamia się dopiero po zgodzie na cookies." : null,
    });
  }
  if (flow.metaSeesPurchases) {
    return check({
      ...base,
      status: "ok",
      summary: "W kodzie strony nie widać piksela, ale Meta zapisuje zakupy - pomiar działa (przez GTM, aplikację sklepu albo Conversions API).",
    });
  }
  const loader = loaderText(scan);
  if (loader) {
    return check({
      ...base,
      status: "unknown",
      summary: `Nie widać piksela Meta w kodzie strony - może być w ${loader}.`,
      fix: flow.metaRuns
        ? "Sprawdź w Menedżerze zdarzeń Meta (Źródła danych), czy piksel odbiera zdarzenia z tej strony."
        : null,
    });
  }
  if (flow.metaRuns) {
    return check({
      ...base,
      status: "bad",
      summary: "Reklamy Meta działają, a na stronie nie widać piksela Meta.",
      fix: `Dodaj piksel: Menedżer zdarzeń Meta → Połącz źródło danych → Internet, albo przez GTM lub aplikację Facebook i Instagram w platformie sklepu. Bez niego Meta nie optymalizuje reklam pod ${goal} i nie buduje grup remarketingowych.`,
    });
  }
  return check({
    ...base,
    status: "unknown",
    summary: "Nie widać piksela Meta. Będzie potrzebny, gdy ruszą reklamy Meta.",
  });
}

function consentCheck(scan: TagScan): AuditCheck {
  const base = { id: "consent" as const, area: "site" as const, title: "Zgody na cookies (Consent Mode)" };
  const cmp = scan.cmps[0] ?? null;
  const parked =
    scan.blockedUntilConsent.google
      ? " Tagi Google ładują się dopiero po zgodzie, więc od osób, które odmówią, Google nie dostaje nawet anonimowych sygnałów i gorzej szacuje brakujące konwersje."
      : "";
  const detail = scan.cmps.length ? `Baner zgód: ${scan.cmps.join(", ")}` : null;

  if (scan.consentDefault && scan.consentV2) {
    return check({
      ...base,
      status: "ok",
      summary: `Tryb zgody Google (v2) jest ustawiony w kodzie strony${cmp ? `, baner: ${cmp}` : ""}.${parked}`,
      detail,
    });
  }
  if (scan.consentDefault) {
    return check({
      ...base,
      status: "warn",
      summary: `Tryb zgody Google jest, ale w starej wersji - brakuje parametrów ad_user_data i ad_personalization.${parked}`,
      fix: "Włącz Consent Mode v2 w banerze zgód albo dopisz oba parametry do gtag('consent', 'default', …). W UE od marca 2024 bez nich Google Ads nie buduje list remarketingowych i traci część konwersji.",
      detail,
    });
  }
  if (cmp) {
    return check({
      ...base,
      status: parked ? "warn" : "unknown",
      summary: `Jest baner zgód (${cmp}), ale nie widać trybu zgody Google w kodzie strony - może go ustawiać ${cmp} albo GTM.${parked}`,
      fix: `Sprawdź w panelu ${cmp}, czy włączony jest Google Consent Mode v2 (albo w GTM: szablon banera z ustawieniami domyślnymi zgód).`,
      detail,
    });
  }
  if (scan.gtmIds.length || scan.webPixels) {
    return check({
      ...base,
      status: "unknown",
      summary: scan.webPixels
        ? "Nie widać banera zgód ani trybu zgody Google w kodzie strony - Shopify może je obsługiwać sam (Customer Privacy)."
        : "Nie widać banera zgód ani trybu zgody Google w kodzie strony - mogą być w GTM.",
      fix: scan.webPixels
        ? "Sprawdź w Shopify: Ustawienia → Prywatność klientów, czy baner zgód jest włączony, a w aplikacji Google & YouTube - tryb zgody."
        : "Sprawdź w GTM, czy jest tag banera zgód z trybem zgody Google v2. Jeśli go nie ma, trzeba go dodać - to wymóg w UE.",
      detail,
    });
  }
  return check({
    ...base,
    status: "bad",
    summary: "Nie widać banera zgód ani trybu zgody Google.",
    fix: "Dodaj baner zgód z obsługą Google Consent Mode v2 (np. Cookiebot, CookieYes, iubenda). Bez niego w UE to ryzyko prawne, a Google Ads ogranicza pomiar konwersji i remarketing.",
    detail,
  });
}

// ---------------------------------------------------------------------------
// Data checks

function sessionsCheck(input: AuditInput): AuditCheck {
  const base = { id: "ga4-sessions" as const, area: "data" as const, title: "Wizyty w GA4" };
  const { ga4, window, today } = input;
  if (!ga4) {
    return check({ ...base, status: "unknown", summary: "Nie udało się odczytać danych z GA4 - spróbuj ponownie za chwilę." });
  }
  if (!ga4.connected) {
    return check({
      ...base,
      status: "unknown",
      summary: "GA4 nie jest połączone z panelem, więc nie widzimy, czy wizyty spływają.",
      fix: "Połącz GA4 w zakładce Połączenia.",
    });
  }
  const total = sumDays(ga4.sessionsByDay, window.from, window.to);
  const last = lastDayWith(ga4.sessionsByDay);
  if (!last) {
    return check({
      ...base,
      status: "bad",
      summary: "GA4 nie zapisało żadnej wizyty od 14 dni.",
      fix: "Sprawdź, czy tag GA4 jest na stronie i czy w panelu wybrana jest właściwa usługa GA4 (zakładka Połączenia).",
    });
  }
  if (last < addDays(today, -GA4_STALE_DAYS)) {
    return check({
      ...base,
      status: "bad",
      summary: `Ostatnie wizyty w GA4 są z ${shortDate(last)} - od tamtej pory nic nie spływa.`,
      fix: "Tag mógł zniknąć ze strony (np. po zmianie szablonu albo banera zgód) albo przestało działać połączenie z GA4. Sprawdź oba.",
    });
  }
  return check({
    ...base,
    status: "ok",
    summary: `GA4 zapisało ${num(total)} ${plural(total, "wizytę", "wizyty", "wizyt")} w 14 dni, ostatnie z ${shortDate(last)}.`,
  });
}

// Event names that usually mean "someone got in touch" - candidates to mark
// as key events when none is set up.
const LEAD_EVENT_RE = /lead|kontakt|contact|form|submit|tel|phone|call|zapytan|mail|wycen|quote|book|rezerw|sign_up|signup/i;
const AUTO_EVENTS = new Set([
  "page_view",
  "session_start",
  "first_visit",
  "user_engagement",
  "scroll",
  "click",
  "view_search_results",
  "form_start",
  "file_download",
  "video_start",
  "video_progress",
  "video_complete",
]);

function keyEventsCheck(input: AuditInput, shopPurchases: number | null): AuditCheck | null {
  const base = { id: "ga4-key-events" as const, area: "data" as const, title: "Zdarzenia kluczowe w GA4" };
  const r = input.keyEvents;
  if (r.kind === "not-connected") return null;
  if (r.kind === "failed") {
    return check({
      ...base,
      status: "unknown",
      summary: "Nie udało się pobrać listy zdarzeń z GA4 - spróbuj ponownie za chwilę.",
    });
  }
  const events = [...r.events].sort((a, b) => b.count - a.count);
  if (!events.length) {
    return check({
      ...base,
      status: "bad",
      summary: "GA4 nie zapisało żadnego zdarzenia od 14 dni.",
      fix: "Sprawdź, czy tag GA4 jest na stronie i wysyła dane do tej usługi.",
    });
  }
  const keyed = events.filter((e) => e.keyEvents > 0).sort((a, b) => b.keyEvents - a.keyEvents);
  const names = (list: typeof events, withCounts: boolean) =>
    list
      .slice(0, 4)
      .map((e) => (withCounts ? `${e.name} (${num(e.keyEvents || e.count)})` : e.name))
      .join(", ");
  // Counts stay out for engagement clients: the number of leads is a metric
  // their panel doesn't show (roadmap item 22, owner's call) - the audit only
  // says whether the events arrive.
  const withCounts = input.shop;

  if (keyed.length) {
    if (input.shop && !keyed.some((e) => e.name === "purchase") && (shopPurchases ?? 0) > 0) {
      return check({
        ...base,
        status: "warn",
        summary: `Zakup (purchase) nie jest oznaczony jako zdarzenie kluczowe. Kluczowe są: ${names(keyed, withCounts)}.`,
        fix: "GA4 → Administracja → Zdarzenia: przy „purchase” zaznacz „Oznacz jako zdarzenie kluczowe”. Bez tego Google Ads nie zaimportuje zakupów z GA4.",
      });
    }
    return check({
      ...base,
      status: "ok",
      summary: `Zdarzenia kluczowe spływają: ${names(keyed, withCounts)}.`,
    });
  }
  const candidates = events.filter((e) => !AUTO_EVENTS.has(e.name) && LEAD_EVENT_RE.test(e.name));
  const hint = candidates.length
    ? ` Są za to zdarzenia ${names(candidates.map((e) => ({ ...e, keyEvents: 0 })), withCounts)}, które można oznaczyć jako kluczowe.`
    : "";
  return check({
    ...base,
    status: "warn",
    summary: `Od 14 dni nie zapisało się żadne zdarzenie kluczowe - GA4 nie pokazuje, ile osób ${input.shop ? "kupiło" : "się odezwało"}.${hint}`,
    fix: input.shop
      ? "GA4 → Administracja → Zdarzenia: oznacz „purchase” jako zdarzenie kluczowe. Jeśli go nie ma, sklep nie wysyła zdarzenia zakupu do GA4."
      : "GA4 → Administracja → Zdarzenia: oznacz jako kluczowe to, co oznacza kontakt - wysłanie formularza, kliknięcie w telefon lub e-mail. Bez tego nie widać, ile osób z reklam się odzywa.",
  });
}

/** Days the shop reported inside the window (the comparison's base). */
function shopDays(input: AuditInput): Set<string> | null {
  const s = input.shopOrders;
  if (!s || s.feed !== "ok") return null;
  const days = Object.keys(s.ordersByDay).filter((d) => d >= input.window.from && d <= input.window.to);
  return days.length ? new Set(days) : null;
}

export function estimateLeak(input: AuditInput): LeakEstimate | null {
  const days = shopDays(input);
  if (!input.shop || !days) return null;
  const { from, to } = input.window;
  const shopOrders = sumDays(input.shopOrders?.ordersByDay, from, to, days);
  const ga4Purchases = input.ga4?.connected && input.ga4.purchasesByDay ? sumDays(input.ga4.purchasesByDay, from, to, days) : null;
  const metaPurchases =
    input.meta?.connected && input.meta.purchasesByDay ? sumDays(input.meta.purchasesByDay, from, to, days) : null;
  const googlePurchases =
    input.google?.connected && input.google.purchaseLabelled && input.google.purchasesByDay
      ? sumDays(input.google.purchasesByDay, from, to, days)
      : null;
  const ga4Missing = ga4Purchases === null ? null : Math.max(0, shopOrders - ga4Purchases);
  const ga4MissingShare = ga4Missing === null || shopOrders <= 0 ? null : ga4Missing / shopOrders;
  return {
    days: days.size,
    shopOrders,
    ga4Purchases,
    metaPurchases,
    googlePurchases,
    ga4Missing,
    ga4MissingShare,
    ga4MissingMonthly: ga4Missing === null ? null : Math.round((ga4Missing / days.size) * 30),
    metaShare: metaPurchases === null || shopOrders <= 0 ? null : metaPurchases / shopOrders,
  };
}

function ga4PurchasesCheck(input: AuditInput, est: LeakEstimate | null): AuditCheck | null {
  const base = { id: "ga4-purchases" as const, area: "data" as const, title: "Zakupy w GA4" };
  const { ga4, window } = input;
  if (!input.shop || !ga4?.connected || !ga4.purchasesByDay) return null;
  const purchases = sumDays(ga4.purchasesByDay, window.from, window.to);
  const sessions = sumDays(ga4.sessionsByDay, window.from, window.to);

  if (est && est.ga4Purchases !== null && est.shopOrders >= MIN_ORDERS_TO_COMPARE) {
    const seen = est.ga4Purchases;
    const detail = `Sklep: ${num(est.shopOrders)} · GA4: ${num(seen)} (${est.days} ${plural(est.days, "dzień", "dni", "dni")} z danymi sklepu)`;
    if (seen > est.shopOrders * OVERCOUNT) {
      return check({
        ...base,
        status: "warn",
        summary: `GA4 liczy więcej zakupów (${num(seen)}) niż sklep miał zamówień (${num(est.shopOrders)}).`,
        fix: "Zdarzenie purchase wysyła się pewnie dwa razy - np. przy odświeżeniu strony z podziękowaniem albo z dwóch tagów naraz. Zostaw jedno źródło i blokuj powtórkę tego samego numeru zamówienia.",
        detail,
      });
    }
    const share = est.ga4MissingShare ?? 0;
    const missing = est.ga4Missing ?? 0;
    if (share <= GA4_GAP_OK) {
      return check({
        ...base,
        status: "ok",
        summary: `GA4 widzi ${pct(1 - share)} zamówień ze sklepu - to norma (część osób blokuje śledzenie).`,
        detail,
      });
    }
    return check({
      ...base,
      status: share > GA4_GAP_BAD ? "bad" : "warn",
      summary: `GA4 nie widzi ok. ${num(missing)} z ${num(est.shopOrders)} zamówień (${pct(share)}).`,
      fix:
        share > GA4_GAP_BAD
          ? "Tak duża luka to zwykle zdarzenie purchase, które nie odpala się przy części płatności (np. powrót z bramki płatniczej na inną stronę) albo tagi blokowane do zgody bez trybu zgody Google. Sprawdź stronę podziękowania dla każdej metody płatności."
          : "Część luki to osoby, które odrzucają cookies lub blokują reklamy. Tryb zgody Google v2 w trybie zaawansowanym i tagowanie po stronie serwera odzyskują część tych zakupów.",
      detail,
    });
  }

  if (purchases > 0) {
    return check({
      ...base,
      status: "ok",
      summary: `GA4 zapisało ${num(purchases)} ${plural(purchases, "zakup", "zakupy", "zakupów")} w 14 dni.`,
    });
  }
  if (sessions >= MIN_SESSIONS_FOR_PURCHASES) {
    return check({
      ...base,
      status: "bad",
      summary: `GA4 nie zapisało żadnego zakupu przy ${num(sessions)} ${plural(sessions, "wizycie", "wizytach", "wizytach")} w 14 dni.`,
      fix: "Zdarzenie purchase nie działa: sprawdź stronę z podziękowaniem za zamówienie i integrację GA4 w platformie sklepu (e-commerce musi wysyłać „purchase” z numerem i wartością zamówienia).",
    });
  }
  return check({
    ...base,
    status: "unknown",
    summary: "GA4 nie zapisało zakupów, ale ruchu jest za mało, żeby to ocenić.",
  });
}

function metaPurchasesCheck(input: AuditInput, est: LeakEstimate | null): AuditCheck | null {
  const base = { id: "meta-purchases" as const, area: "data" as const, title: "Zakupy w Meta (piksel i Conversions API)" };
  const m = input.meta;
  if (!input.shop || !m?.connected) return null;
  const { from, to } = input.window;
  if (m.spend <= 0) {
    return check({ ...base, status: "unknown", summary: "Reklamy Meta nie wydawały w ostatnich 14 dniach - nie ma czego porównać." });
  }
  if (!m.purchasesByDay) {
    return check({ ...base, status: "unknown", summary: "Nie udało się odczytać zakupów z Meta - spróbuj ponownie za chwilę." });
  }
  const purchases = sumDays(m.purchasesByDay, from, to);
  const orders = est && est.shopOrders >= MIN_ORDERS_TO_COMPARE ? est : null;
  const ga4Total = input.ga4?.purchasesByDay ? sumDays(input.ga4.purchasesByDay, from, to) : null;

  if (purchases === 0) {
    if (m.spend >= MIN_SPEND_FOR_PURCHASES && m.clicks >= MIN_CLICKS_FOR_PURCHASES) {
      return check({
        ...base,
        status: "bad",
        summary: `Meta nie zapisała żadnego zakupu przy ${zl(m.spend)} wydatków i ${num(m.clicks)} kliknięciach${orders ? `, a sklep miał ${ordersText(orders.shopOrders)}` : ""}.`,
        fix: "Piksel ani Conversions API nie wysyłają zdarzenia Purchase. Sprawdź w Menedżerze zdarzeń Meta, czy Purchase przychodzi ze strony z podziękowaniem i czy jest przypisany do tego konta reklamowego.",
      });
    }
    return check({ ...base, status: "unknown", summary: "Meta nie zapisała zakupów, ale reklamy wydały za mało, żeby to ocenić." });
  }
  if (orders && purchases > orders.shopOrders * OVERCOUNT) {
    return check({
      ...base,
      status: "warn",
      summary: `Meta przypisuje sobie więcej zakupów (${num(purchases)}) niż sklep miał wszystkich zamówień (${num(orders.shopOrders)}).`,
      fix: "Zdarzenie Purchase jest pewnie liczone podwójnie - zwykle piksel i Conversions API bez wspólnego event_id. Ustaw deduplikację (ten sam event_id w obu) i sprawdź w Menedżerze zdarzeń.",
      detail: `${orders.days} ${plural(orders.days, "dzień", "dni", "dni")} z danymi sklepu`,
    });
  }
  if (!orders && ga4Total !== null && ga4Total >= 20 && purchases > ga4Total * 1.5) {
    return check({
      ...base,
      status: "warn",
      summary: `Meta przypisuje sobie ${num(purchases)} ${plural(purchases, "zakup", "zakupy", "zakupów")}, a GA4 zapisało w całym sklepie ${num(ga4Total)}.`,
      fix: "Możliwe podwójne liczenie zdarzenia Purchase (piksel i Conversions API bez wspólnego event_id). Sprawdź deduplikację w Menedżerze zdarzeń Meta.",
    });
  }
  return check({
    ...base,
    status: "ok",
    summary: orders
      ? `Meta przypisuje reklamom ${num(purchases)} z ${num(orders.shopOrders)} zamówień (${pct(purchases / orders.shopOrders)}). To tylko zakupy po reklamach Meta, więc mniej niż w sklepie to norma.`
      : `Meta zapisała ${num(purchases)} ${plural(purchases, "zakup", "zakupy", "zakupów")} po reklamach w 14 dni.`,
  });
}

function googleConversionsCheck(input: AuditInput, est: LeakEstimate | null): AuditCheck | null {
  const base = { id: "google-conversions" as const, area: "data" as const, title: "Konwersje w Google Ads" };
  const g = input.google;
  if (!input.shop || !g?.connected) return null;
  if (g.spend <= 0) {
    return check({ ...base, status: "unknown", summary: "Reklamy Google nie wydawały w ostatnich 14 dniach - nie ma czego porównać." });
  }
  if (!g.purchasesByDay) {
    return check({ ...base, status: "unknown", summary: "Nie udało się odczytać konwersji z Google Ads - spróbuj ponownie za chwilę." });
  }
  const total = sumDays(g.purchasesByDay, input.window.from, input.window.to);
  const noun = g.purchaseLabelled
    ? plural(total, "zakup", "zakupy", "zakupów")
    : plural(total, "konwersję", "konwersje", "konwersji");
  if (total === 0) {
    if (g.spend >= MIN_SPEND_FOR_PURCHASES && g.clicks >= MIN_CLICKS_FOR_PURCHASES) {
      return check({
        ...base,
        status: "bad",
        summary: `Google Ads nie zapisało żadnej ${g.purchaseLabelled ? "konwersji zakupu" : "konwersji"} przy ${zl(g.spend)} wydatków.`,
        fix: "Sprawdź w Google Ads → Cele → Konwersje, czy konwersja zakupu ma stan „Aktywna” (tag Google Ads albo import z GA4). Bez niej inteligentne stawki nie wiedzą, które kliknięcia sprzedają.",
      });
    }
    return check({ ...base, status: "unknown", summary: "Google Ads nie zapisało konwersji, ale reklamy wydały za mało, żeby to ocenić." });
  }
  if (g.purchaseLabelled && est?.googlePurchases != null && est.shopOrders >= MIN_ORDERS_TO_COMPARE && est.googlePurchases > est.shopOrders * OVERCOUNT) {
    return check({
      ...base,
      status: "warn",
      summary: `Google Ads liczy więcej zakupów (${num(est.googlePurchases)}) niż sklep miał wszystkich zamówień (${num(est.shopOrders)}).`,
      fix: "Ta sama sprzedaż jest pewnie liczona dwa razy - np. konwersja z tagu Google Ads i import z GA4 ustawione jednocześnie jako główne. Zostaw jedną jako główną.",
    });
  }
  return check({
    ...base,
    status: "ok",
    summary: `Google Ads zapisało ${num(total)} ${noun} w 14 dni.`,
    detail: g.purchaseLabelled ? null : "Google Ads nie rozdziela tu zakupów od innych konwersji.",
  });
}

// ---------------------------------------------------------------------------
// Reading stored ad rows (kept here so the parsing is unit-tested)

// Meta reports one purchase under several overlapping action types; the
// broadest present wins. Mirrors PURCHASE_TYPES in lib/integrations/meta-ads.ts
// (that module pulls in the Meta SDK, so it can't be imported here).
const META_PURCHASE_TYPES = [
  "omni_purchase",
  "purchase",
  "offsite_conversion.fb_pixel_purchase",
  "onsite_web_purchase",
];

/**
 * Purchases on one stored Meta row: raw_data.purchases when the sync wrote it
 * (shops and seasonal clients), else picked from the raw actions.
 */
export function metaRowPurchases(stored: unknown, actions: unknown): number {
  if (stored !== null && stored !== undefined && stored !== "") {
    const n = Number(stored);
    if (Number.isFinite(n)) return Math.max(0, n);
  }
  if (!Array.isArray(actions)) return 0;
  for (const type of META_PURCHASE_TYPES) {
    const hit = actions.find((a) => (a as { action_type?: unknown } | null)?.action_type === type) as
      | { value?: unknown }
      | undefined;
    if (hit) return Math.max(0, Math.round(Number.parseFloat(String(hit.value ?? "0")) || 0));
  }
  return 0;
}

// ---------------------------------------------------------------------------
// The whole audit

const ISSUE: ReadonlySet<CheckStatus> = new Set(["warn", "bad"]);

function headlineOf(
  checks: readonly AuditCheck[],
  est: LeakEstimate | null,
  siteGap: "error" | "no-url" | null
): { headline: string; subline: string } {
  const issues = checks.filter((c) => ISSUE.has(c.status)).length;
  const unknown = checks.filter((c) => c.status === "unknown").length;
  const gap =
    est && est.ga4MissingShare !== null && est.shopOrders >= MIN_ORDERS_TO_COMPARE && est.ga4MissingShare > GA4_GAP_OK
      ? `GA4 nie widzi ok. ${num(est.ga4Missing ?? 0)} z ${num(est.shopOrders)} zamówień (${pct(est.ga4MissingShare)})${
          est.ga4MissingMonthly ? ` - to ok. ${num(est.ga4MissingMonthly)} w miesiącu` : ""
        }.`
      : null;
  const toCheck = unknown ? `${unknown} ${plural(unknown, "rzecz", "rzeczy", "rzeczy")} do sprawdzenia ręcznie.` : null;
  if (issues === 0) {
    return {
      headline:
        siteGap === "error"
          ? "Dane spływają, strony nie udało się sprawdzić"
          : siteGap === "no-url"
            ? "Dane spływają, brakuje adresu strony"
            : "Mierzenie wygląda dobrze",
      subline: [unknown ? toCheck : siteGap ? "W danych nie znaleźliśmy problemów." : "Nie znaleźliśmy problemów.", gap]
        .filter(Boolean)
        .join(" "),
    };
  }
  return {
    headline: `${issues} ${plural(issues, "rzecz", "rzeczy", "rzeczy")} do poprawy`,
    subline: [gap, toCheck].filter(Boolean).join(" ") || "Szczegóły i co z tym zrobić - poniżej.",
  };
}

/** The audit from everything read. Deterministic: same input, same result. */
export function assessTracking(input: AuditInput): AuditResult {
  const { site, shop, window } = input;
  const scan = site.kind === "ok" && !site.scan.botWall ? site.scan : null;
  const notes: string[] = [];
  let siteError: string | null = null;
  if (site.kind === "error") siteError = site.message;
  if (site.kind === "ok" && site.scan.botWall) {
    siteError = "Strona pokazała ochronę przed botami zamiast treści, więc nie da się przeczytać jej kodu. Tagi oceniamy tylko po danych.";
  }
  if (scan && site.kind === "ok") {
    const host = (u: string) => {
      try {
        return new URL(u).hostname.replace(/^www\./, "");
      } catch {
        return u;
      }
    };
    if (host(site.finalUrl) !== host(site.url)) notes.push(`Strona przekierowała na ${host(site.finalUrl)} - sprawdziliśmy tę stronę.`);
    if (site.truncated) notes.push("Strona jest bardzo duża - sprawdziliśmy jej początek (tagi zwykle są w nagłówku).");
    if (scan.clientRendered) {
      notes.push("Strona buduje treść w przeglądarce - część tagów może dochodzić z plików JS, więc „nie widać w kodzie” nie musi znaczyć „nie ma”.");
    }
  }

  const ga4Days = input.ga4?.sessionsByDay ?? {};
  const lastVisit = lastDayWith(ga4Days);
  const metaPurchasesInWindow = input.meta?.purchasesByDay ? sumDays(input.meta.purchasesByDay, window.from, window.to) : 0;
  const flow: Flow = {
    ga4Flows: !!input.ga4?.connected && !!lastVisit && lastVisit >= addDays(input.today, -GA4_STALE_DAYS),
    metaRuns: !!input.meta?.connected && input.meta.spend > 0,
    metaSeesPurchases: shop && metaPurchasesInWindow > 0,
  };

  const est = estimateLeak(input);
  const ga4Purchases = input.ga4?.purchasesByDay ? sumDays(input.ga4.purchasesByDay, window.from, window.to) : null;
  const checks: AuditCheck[] = [];
  if (scan) {
    checks.push(ga4TagCheck(scan, flow, !!input.ga4?.connected), metaPixelCheck(scan, flow, shop), consentCheck(scan));
  }
  checks.push(sessionsCheck(input));
  for (const c of [
    keyEventsCheck(input, ga4Purchases),
    ga4PurchasesCheck(input, est),
    metaPurchasesCheck(input, est),
    googleConversionsCheck(input, est),
  ]) {
    if (c) checks.push(c);
  }

  let estimateNote: string | null = null;
  if (shop && !est) {
    estimateNote =
      input.shopOrders?.feed === "silent"
        ? "Sklep nie przysłał zamówień za ostatnie 14 dni, więc nie porównamy ich z GA4 i Meta - sprawdź połączenie sklepu z panelem."
        : "Podłącz dane o zamówieniach ze sklepu, a policzymy, ile zakupów gubi GA4 i Meta.";
  } else if (est && est.shopOrders < MIN_ORDERS_TO_COMPARE) {
    estimateNote = `Sklep miał w tym czasie ${ordersText(est.shopOrders)} - za mało, żeby rzetelnie policzyć, ile gubią GA4 i Meta.`;
  }

  const { headline, subline } = headlineOf(checks, est, siteError !== null ? "error" : site.kind === "no-url" ? "no-url" : null);
  return {
    version: 1,
    checkedAt: input.now,
    shop,
    window,
    website: {
      url: site.kind === "no-url" ? null : site.url,
      finalUrl: site.kind === "ok" ? site.finalUrl : null,
      error: siteError,
      platform: scan?.platform ?? null,
      notes,
    },
    checks,
    estimate: est,
    estimateNote,
    headline,
    subline,
  };
}

/** Minutes until `checkedAt` + `cooldownMin` (0 when a new check may run). */
export function cooldownLeftMin(checkedAt: string | null | undefined, now: string, cooldownMin: number): number {
  if (!checkedAt) return 0;
  const t = Date.parse(checkedAt);
  if (!Number.isFinite(t)) return 0;
  const left = t + cooldownMin * 60_000 - Date.parse(now);
  return left > 0 ? Math.ceil(left / 60_000) : 0;
}

/** A stored payload this code can read, or null (older shape, junk). */
export function readStoredAudit(value: unknown): AuditResult | null {
  const v = value as Partial<AuditResult> | null;
  if (!v || typeof v !== "object" || v.version !== 1 || typeof v.checkedAt !== "string" || !Array.isArray(v.checks)) return null;
  return v as AuditResult;
}

// "Reklamy na produkty bez stanu": Google ads (or the shop's own sales)
// pointing at products Merchant Center says are out of stock or
// disapproved, as one alert in plain Polish. Pure and import-free except for
// types (no "@/", no date library): the unit tests run this file directly
// under Node's type stripping.
//
// The statuses are fetched by the Google Ads sync (never on page load) and
// kept per client in report_cache (lib/integrations/merchant-status.ts);
// detectAnomalies reads the snapshot and puts this card next to the other
// alerts, so it shows on Alerty, in Dziś, on the bell and in the e-mails.
//
// Rules, plainly:
// - Shops only, a Merchant Center the service account reads ("ok" at the
//   last attempt) and a scan finished within STALE_MS; otherwise nothing.
// - Ads first: products Google Ads spent on in the last 7 days. Without any
//   (no Shopping / Performance Max campaign reports products), products
//   that sold in the last 14 days. Nothing matched: no card.
// - Ważne when the money (or sales) behind those products is worth a look:
//   HIGH_ADS_COST / HIGH_SALES, or HIGH_SHARE of the whole. Informacja otherwise.
// - Client copy has no offer ids or Google jargon; ids, links and Google's
//   issue texts go to `agencyNote` (Alerty for the agency, e-mails).

import type { IssueTopic, MerchantItem, MerchantSnapshot } from "../integrations/merchant-status";

export interface MerchantProductAlert {
  /** The same while the problem lasts (notify-alerts e-mails it once). */
  id: string;
  severity: "high" | "medium";
  scope: "client";
  /** Ends in " · Google" (the card's platform tag). */
  scopeLabel: string;
  /** Anomaly.metric. */
  label: string;
  /** Share of the cost (or sales) behind the products, in %: orders cards of one severity. */
  changePct: number;
  title: string;
  description: string;
  /** The products with the most cost (sales), named: the card lists them, e-mails add them. */
  list: { caption: string; rows: Array<{ name: string; note: string | null; value: string | null }>; more: number };
  why: string;
  action: string;
  agencyNote: string;
  since: string;
  sinceLabel: string;
}

export interface MerchantAlertInput {
  /** Warsaw today, yyyy-MM-dd. */
  today: string;
  nowMs: number;
  snapshot: MerchantSnapshot | null | undefined;
  /** client_type 'ecommerce'; false = never a card (null: unknown, trust the snapshot). */
  shop: boolean | null;
}

// ---- thresholds -------------------------------------------------------------

/** A scan older than this says nothing (scans every 6 h; a day of failures). */
export const STALE_MS = 30 * 3_600_000;
/** Ad cost over 7 days behind the products that makes the card Ważne (grosze). */
export const HIGH_ADS_COST = 10_000;
/** Sales over 14 days behind the products that makes the card Ważne (grosze). */
export const HIGH_SALES = 100_000;
/** ...or this share of all products' cost (sales). */
export const HIGH_SHARE = 0.05;
/** Products named on the card. */
const NAMED = 3;
/** Products listed for the agency. */
const AGENCY_ITEMS = 8;

export const MERCHANT_ALERT_ID = "merchant-products";

// ---- helpers ------------------------------------------------------------------

function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Polish plural: 1 produkt, 2-4 produkty, 5+ produktów (12-14 produktów). */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
}

/** "od dziś", "od wczoraj", "od 28.12". */
function sinceLabel(since: string, today: string): string {
  if (since >= today) return "od dziś";
  if (since === addDaysIso(today, -1)) return "od wczoraj";
  return `od ${Number(since.slice(8, 10))}.${since.slice(5, 7)}`;
}

const groupThousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** Grosze as a person says an approximate amount: 7 zł, 40 zł, 1 250 zł. */
export function roughZl(grosze: number): string {
  const zl = Math.max(0, grosze) / 100;
  const r = zl < 100 ? Math.round(zl) : zl < 1000 ? Math.round(zl / 10) * 10 : Math.round(zl / 50) * 50;
  return `${groupThousands(Math.max(1, r))} zł`;
}

/** Exact grosze for the agency: "120,40 zł". */
const exactZl = (grosze: number) => `${groupThousands(Math.floor(grosze / 100))},${String(Math.abs(grosze) % 100).padStart(2, "0")} zł`;

/** A product's name as the card says it (the card truncates; e-mails get it whole up to 80). */
function nameOf(item: MerchantItem): string {
  const t = (item.title ?? "").replace(/\s+/g, " ").trim() || "Produkt bez nazwy";
  return t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t;
}

/** Why Google disapproved, as the client reads it under the product's name. */
const TOPIC_PL: Record<IssueTopic, string> = {
  price: "inna cena niż na stronie",
  availability: "inna dostępność niż na stronie",
  image: "zdjęcie nie spełnia wymagań Google",
  landing_page: "strona produktu nie działa",
  identifier: "brak kodu produktu (GTIN) lub marki",
  shipping: "brak ustawień dostawy",
  policy: "niezgodny z zasadami Google",
  data: "brakujące lub błędne dane",
  other: "",
};

/** "brak na stanie", "odrzucony - inna cena niż na stronie", both. */
function noteOf(item: MerchantItem): string {
  const topic = (item.topics ?? []).map((t) => TOPIC_PL[t]).find(Boolean);
  const rejected = item.disapproved ? `odrzucony przez Google${topic ? ` - ${topic}` : ""}` : null;
  return [item.outOfStock ? "brak na stanie" : null, rejected].filter(Boolean).join(", ");
}

type Mix = "stock" | "rejected" | "both";

// ---- copy -----------------------------------------------------------------------

function title(n: number, mix: Mix, basis: "ads" | "sales"): string {
  const noun = plural(n, "produkt", "produkty", "produktów");
  const one = n === 1;
  const verb = plural(n, "jest", "są", "jest");
  const state =
    mix === "stock"
      ? plural(n, "niedostępny", "niedostępne", "niedostępnych")
      : plural(n, "niedostępny lub odrzucony", "niedostępne lub odrzucone", "niedostępnych lub odrzuconych");
  if (basis === "ads") {
    if (mix === "rejected") return one ? "Google odrzucił produkt z reklam" : `Google odrzucił ${n} ${noun} z reklam`;
    return `${one ? "Produkt z reklam Google" : `${n} ${noun} z reklam Google`} ${verb} ${state}`;
  }
  const which = plural(n, "który się sprzedaje", "które się sprzedają", "które się sprzedają");
  if (mix === "rejected") return one ? `Google odrzucił produkt, ${which}` : `Google odrzucił ${n} ${noun}, ${which}`;
  return `${one ? `Produkt, ${which},` : `${n} ${noun}, ${which},`} ${verb} ${state}`;
}

/**
 * "3 z nich nie ma na stanie, a 2 Google odrzucił." (both kinds only). With
 * more products than stored the counts would not add up: said in words.
 */
function breakdown(items: MerchantItem[], more: number): string {
  if (more > 0) return "Części z nich nie ma na stanie, a część Google odrzucił.";
  const stock = items.filter((i) => i.outOfStock).length;
  const rejected = items.filter((i) => i.disapproved).length;
  return `${stock} z nich nie ma na stanie, a ${rejected} Google odrzucił.`;
}

function whyText(mix: Mix, basis: "ads" | "sales", single: boolean): string {
  const lead =
    basis === "ads"
      ? single
        ? "Na ten produkt szły ostatnio pieniądze z reklam, więc ludzie go szukają."
        : "Na te produkty szły ostatnio pieniądze z reklam, więc ludzie ich szukają."
      : single
        ? "Ten produkt się sprzedaje, więc ludzie go szukają."
        : "Te produkty się sprzedają, więc ludzie ich szukają.";
  switch (mix) {
    case "stock":
      return `${lead} Produktu bez stanu Google nie pokazuje w reklamach, a kto trafi na jego stronę, nie może go kupić.`;
    case "rejected":
      return `${lead} Odrzuconego produktu Google nie pokazuje w reklamach, więc sprzedaż z reklam przepada.`;
    case "both":
    default:
      return `${lead} Produktów bez stanu i odrzuconych Google nie pokazuje w reklamach, więc sprzedaż z reklam przepada.`;
  }
}

function actionText(mix: Mix, single: boolean): string {
  switch (mix) {
    case "stock":
      return single
        ? "Sprawdzamy stan w sklepie i w pliku produktowym, a budżet przesuwamy na podobne, dostępne produkty. Jeśli wiesz, kiedy towar wróci, daj nam znać."
        : "Sprawdzamy stany w sklepie i w pliku produktowym, a budżet przesuwamy na podobne, dostępne produkty. Jeśli wiesz, kiedy towar wróci, daj nam znać.";
    case "rejected":
      return single
        ? "Poprawiamy dane produktu w Merchant Center (np. cenę, zdjęcie, opis) albo prosimy Google o ponowne sprawdzenie, jeśli odrzucenie jest niesłuszne."
        : "Poprawiamy dane produktów w Merchant Center (np. cenę, zdjęcie, opis) albo prosimy Google o ponowne sprawdzenie, jeśli odrzucenie jest niesłuszne.";
    case "both":
    default:
      return "Poprawiamy w Merchant Center to, co Google odrzucił, a budżet z produktów bez stanu przesuwamy na podobne, dostępne. Jeśli wiesz, kiedy towar wróci, daj nam znać.";
  }
}

function agencyNote(snap: MerchantSnapshot, items: MerchantItem[], basis: "ads" | "sales"): string {
  const listed = items.slice(0, AGENCY_ITEMS).map((i) => {
    const state = [i.outOfStock ? "brak w magazynie" : null, i.disapproved ? "odrzucony w Reklamach produktowych" : null]
      .filter(Boolean)
      .join(", ");
    const reasons = i.reasons?.length ? `: ${i.reasons.join("; ")}` : "";
    const signal =
      basis === "ads"
        ? `${exactZl(i.cost ?? 0)}, ${i.clicks ?? 0} ${plural(i.clicks ?? 0, "kliknięcie", "kliknięcia", "kliknięć")} w 7 dni`
        : `${exactZl(i.revenue ?? 0)}, ${i.units ?? 0} szt. w 14 dni`;
    const link = i.link ? `, ${i.link.split("?")[0].slice(0, 90)}` : "";
    return `${i.offerId} „${(i.title ?? "").slice(0, 60)}” (${state}${reasons}; ${signal}${link})`;
  });
  const rest = items.length + snap.more - listed.length;
  const c = snap.catalog;
  const catalog = c
    ? ` Katalog: ${groupThousands(c.products)} produktów, ${groupThousands(c.outOfStock)} bez stanu, ${groupThousands(c.disapproved)} odrzuconych w Reklamach produktowych${c.partial ? " (sprawdzona część katalogu)" : ""}.`
    : "";
  const source =
    basis === "sales" ? ` Sprzedaż: ${snap.salesSource === "shop" ? "dane sklepu" : "GA4 (produkty)"}; Google Ads nie podało kosztów produktów.` : "";
  return `Merchant Center ${snap.merchantId}: ${listed.join("; ")}${rest > 0 ? `; i ${rest} więcej` : ""}.${catalog}${source}`;
}

// ---- the alert ------------------------------------------------------------------

/** The Merchant Center card, or null when there is nothing (or nothing current) to say. */
export function merchantProductAlert(input: MerchantAlertInput): MerchantProductAlert | null {
  const snap = input.snapshot;
  if (!snap || input.shop === false) return null;
  if (snap.access !== "ok" || snap.basis === "none" || !snap.items?.length) return null;
  const checked = Date.parse(snap.checkedAt ?? "");
  if (!Number.isFinite(checked) || input.nowMs - checked > STALE_MS) return null;

  const basis = snap.basis;
  const items = snap.items;
  const n = items.length + Math.max(0, snap.more ?? 0);
  const rejected = items.filter((i) => i.disapproved).length;
  const anyStock = items.some((i) => i.outOfStock);
  const mix: Mix = rejected === 0 ? "stock" : !anyStock ? "rejected" : "both";
  const single = n === 1;

  const value = (i: MerchantItem) => (basis === "ads" ? i.cost ?? 0 : i.revenue ?? 0);
  const sum = items.reduce((s, i) => s + value(i), 0);
  const total = basis === "ads" ? snap.adsTotal ?? 0 : snap.salesTotal ?? 0;
  const share = total > 0 ? Math.min(1, sum / total) : 0;
  const high = basis === "ads" ? sum >= HIGH_ADS_COST || share >= HIGH_SHARE : sum >= HIGH_SALES || share >= HIGH_SHARE;

  const parts: string[] = [];
  if (mix === "both") parts.push(breakdown(items, snap.more ?? 0));
  if (basis === "ads") {
    parts.push(
      single
        ? `W ostatnich 7 dniach reklamy tego produktu kosztowały ok. ${roughZl(sum)}.`
        : `W ostatnich 7 dniach reklamy tych produktów kosztowały ok. ${roughZl(sum)}.`
    );
  } else {
    // The card is about ads: say why these products are an ads matter.
    const them = single ? "go" : "ich";
    parts.push(
      mix === "stock"
        ? `Nie ma ${them} na stanie w Merchant Center, więc reklamy Google ${them} nie pokazują.`
        : `Reklamy Google ${them} nie pokazują.`
    );
    parts.push(`W ostatnich 14 dniach ${single ? "jego" : "ich"} sprzedaż wyniosła ok. ${roughZl(sum)}.`);
  }
  const shown = items.slice(0, NAMED);
  const list = {
    caption: single
      ? "Produkt"
      : basis === "ads"
        ? "Najwięcej kosztowały"
        : "Najwięcej sprzedaży",
    rows: shown.map((i) => ({ name: nameOf(i), note: noteOf(i) || null, value: `ok. ${roughZl(value(i))}` })),
    more: n - shown.length,
  };

  const since = snap.since && snap.since <= input.today ? snap.since : input.today;
  return {
    id: MERCHANT_ALERT_ID,
    severity: high ? "high" : "medium",
    scope: "client",
    scopeLabel: "Merchant Center · Google",
    label: "Produkty",
    changePct: Math.round(share * 1000) / 10,
    title: title(n, mix, basis),
    description: parts.join(" "),
    list,
    why: whyText(mix, basis, single),
    action: actionText(mix, single),
    agencyNote: agencyNote(snap, items, basis),
    since,
    sinceLabel: sinceLabel(since, input.today),
  };
}

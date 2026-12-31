// "Zysk netto" on Wynik dzień po dniu: what really stays of a shop's day
// after VAT, the goods, returns, payment fees and every ad channel.
//
// Pure and import-free on purpose: lib/net-profit/calc.test.ts runs this
// file directly under `node --test` with type stripping, which can't resolve
// the "@/..." alias or extension-less relative imports. Money is grosze
// (integers) throughout; percentages are plain numbers (23 = 23%).
//
// The model, plainly (the page says it in one line):
// - the shop sends gross sales (VAT included): net sales = revenue / (1 + VAT);
// - gross profit on the goods = net sales x margin, product by product where
//   the margins file has the product (lib/net-profit/margins dayMixes), the
//   shop's default margin for the rest and for days sent without a split;
// - returns: that share of sales comes back and the goods go back on the
//   shelf, so what is lost is the margin on them (profit x return rate);
// - payment fees: a share of what the customer paid, refunds included -
//   providers keep their fee on a refunded order;
// - ads: every channel of the day (the page's "Reklamy razem").
// Each part is rounded to whole grosze per day, so the parts always add up
// to the day's figure and the days add up to the period's.

// --------------------------------------------------------------- settings

export interface NetProfitSettings {
  /** Default gross margin on net (ex-VAT) sales, % (ecom_settings.gross_margin_pct). null = not set. */
  marginPct: number | null;
  /** VAT inside the shop's revenue, % - 23 for a Polish shop sending gross amounts, 0 for net. */
  vatPct: number;
  /** Payment provider fee, % of what the customer paid. */
  feePct: number;
  /** Share of sales that comes back, %. */
  returnPct: number;
}

export type SettingKey = keyof NetProfitSettings;

export const DEFAULT_VAT_PCT = 23;

export const DEFAULT_SETTINGS: NetProfitSettings = { marginPct: null, vatPct: DEFAULT_VAT_PCT, feePct: 0, returnPct: 0 };

/** Accepted ranges. The margin must be above 0 (ecom_settings' check); the rest may be 0. */
export const SETTING_LIMITS: Record<SettingKey, { min: number; max: number; label: string }> = {
  marginPct: { min: 0, max: 100, label: "Marża" },
  vatPct: { min: 0, max: 27, label: "VAT" },
  feePct: { min: 0, max: 15, label: "Prowizja" },
  returnPct: { min: 0, max: 80, label: "Zwroty" },
};

/**
 * A percent field as typed: "" -> null (not set), "1,5" / "1.5" / "1,5 %"
 * -> 1.5, anything else -> undefined (invalid).
 */
export function parsePctInput(value: string): number | null | undefined {
  const s = value.trim().replace(/%$/, "").replace(/[\s\u00a0]/g, "");
  if (s === "") return null;
  if (!/^\d+([.,]\d+)?$/.test(s)) return undefined;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}

/** "1,5" for an input's value, "" for not set. */
export function pctInputValue(n: number | null): string {
  return n === null ? "" : n.toLocaleString("pl-PL", { maximumFractionDigits: 2, useGrouping: false });
}

/**
 * The settings checked against SETTING_LIMITS: the same check in the form
 * (instant messages) and in the Server Action (the one that counts). An
 * empty margin is allowed - it switches net profit off; the other three
 * fall back to their defaults when empty.
 */
export function checkSettings(input: {
  marginPct: number | null | undefined;
  vatPct: number | null | undefined;
  feePct: number | null | undefined;
  returnPct: number | null | undefined;
}): { ok: true; settings: NetProfitSettings } | { ok: false; errors: Partial<Record<SettingKey, string>> } {
  const errors: Partial<Record<SettingKey, string>> = {};
  const out: NetProfitSettings = { ...DEFAULT_SETTINGS };
  for (const key of ["marginPct", "vatPct", "feePct", "returnPct"] as const) {
    const v = input[key];
    const { min, max, label } = SETTING_LIMITS[key];
    const range = `${label}: wpisz liczbę od ${key === "marginPct" ? "0,1" : min} do ${max}`;
    if (v === undefined) {
      errors[key] = range;
      continue;
    }
    if (v === null) continue;
    if (!Number.isFinite(v) || v < min || v > max || (key === "marginPct" && v <= 0)) {
      errors[key] = range;
      continue;
    }
    out[key] = Math.round(v * 100) / 100;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, settings: out };
}

/** VAT, fee and returns from a stored payload; anything odd falls back to the default. */
export function storedRates(payload: unknown): Pick<NetProfitSettings, "vatPct" | "feePct" | "returnPct"> {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const pick = (key: "vatPct" | "feePct" | "returnPct") => {
    const v = p[key];
    const { min, max } = SETTING_LIMITS[key];
    return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : DEFAULT_SETTINGS[key];
  };
  return { vatPct: pick("vatPct"), feePct: pick("feePct"), returnPct: pick("returnPct") };
}

// ------------------------------------------------------------------ a day

/** The file's part of a day (lib/net-profit/margins DayMix): revenue with its own margin, and the profit on it, VAT-inclusive. */
export interface ProfitMix {
  ruledRevenue: number;
  ruledProfit: number;
}

export interface DayProfit {
  /** Gross revenue from the shop. */
  revenue: number;
  vat: number;
  /** Cost of the goods sold (net sales - gross profit on them). */
  productCost: number;
  /** Margin lost on goods that come back. */
  returns: number;
  fees: number;
  ads: number;
  /** revenue - vat - productCost - returns - fees - ads. */
  net: number;
  /** Revenue that used a margin from the file. */
  ruledRevenue: number;
}

export function dayProfit(
  revenue: number,
  ads: number,
  mix: ProfitMix | null | undefined,
  s: NetProfitSettings & { marginPct: number }
): DayProfit {
  const divisor = 1 + s.vatPct / 100;
  const netRevenue = Math.round(revenue / divisor);
  const vat = revenue - netRevenue;
  // The mix comes from the same rows as the revenue, so it fits inside it;
  // clamped anyway, scaling the profit with it.
  let ruledRevenue = 0;
  let ruledProfit = 0;
  if (mix && mix.ruledRevenue > 0 && revenue > 0) {
    ruledRevenue = Math.min(mix.ruledRevenue, revenue);
    ruledProfit = mix.ruledProfit * (ruledRevenue / mix.ruledRevenue);
  }
  const grossProfit = ruledProfit + ((revenue - ruledRevenue) * s.marginPct) / 100;
  const productProfit = Math.round(grossProfit / divisor);
  const productCost = netRevenue - productProfit;
  const returns = Math.round((productProfit * s.returnPct) / 100);
  const fees = Math.round((revenue * s.feePct) / 100);
  return {
    revenue,
    vat,
    productCost,
    returns,
    fees,
    ads,
    net: productProfit - returns - fees - ads,
    ruledRevenue: Math.round(ruledRevenue),
  };
}

// ------------------------------------------------------------- the period

export interface ProfitTotals {
  /** Days with revenue that went into the sums. */
  days: number;
  revenue: number;
  vat: number;
  productCost: number;
  returns: number;
  fees: number;
  ads: number;
  net: number;
  ruledRevenue: number;
}

export function sumProfits(list: readonly DayProfit[]): ProfitTotals {
  const t: ProfitTotals = { days: 0, revenue: 0, vat: 0, productCost: 0, returns: 0, fees: 0, ads: 0, net: 0, ruledRevenue: 0 };
  for (const d of list) {
    t.days += 1;
    t.revenue += d.revenue;
    t.vat += d.vat;
    t.productCost += d.productCost;
    t.returns += d.returns;
    t.fees += d.fees;
    t.ads += d.ads;
    t.net += d.net;
    t.ruledRevenue += d.ruledRevenue;
  }
  return t;
}

/** One day of the Wynik table as net profit needs it. */
export interface ProfitRowInput {
  date: string;
  /** null = the shop reported nothing that day: no profit, no loss. */
  revenue: number | null;
  /** All ad costs of the day (grosze). */
  ads: number;
  /** Today, still syncing: shown, kept out of the total. */
  partial: boolean;
}

/** Wynik's table rows (lib/daily-net/calc NetRow) as net profit reads them. */
export function profitRowsOf(
  rows: ReadonlyArray<{ date: string; revenue: number | null; partial: boolean; spend: { total: number } }>
): ProfitRowInput[] {
  return rows.map((r) => ({ date: r.date, revenue: r.revenue, ads: r.spend.total, partial: r.partial }));
}

export interface NetProfitView {
  settings: NetProfitSettings & { marginPct: number };
  /** Days with revenue, today included. */
  byDate: Record<string, DayProfit>;
  /** Finished days with revenue. */
  total: ProfitTotals;
  /** total.net / total.revenue; null without revenue. */
  netShare: number | null;
  /** Gross margin over the period on net sales, file and default together; null without sales. */
  blendedMarginPct: number | null;
}

/**
 * Net profit for the page's rows. Null until the default margin is set:
 * without it there is nothing honest to show (the page asks for it).
 */
export function buildNetProfit(
  rows: readonly ProfitRowInput[],
  mixes: Readonly<Record<string, ProfitMix | undefined>>,
  settings: NetProfitSettings
): NetProfitView | null {
  if (settings.marginPct === null || !(settings.marginPct > 0)) return null;
  const s = { ...settings, marginPct: settings.marginPct };
  const byDate: Record<string, DayProfit> = {};
  const finished: DayProfit[] = [];
  for (const r of rows) {
    if (r.revenue === null) continue;
    const d = dayProfit(r.revenue, r.ads, mixes[r.date], s);
    byDate[r.date] = d;
    if (!r.partial) finished.push(d);
  }
  const total = sumProfits(finished);
  const netSales = total.revenue - total.vat;
  return {
    settings: s,
    byDate,
    total,
    netShare: total.revenue > 0 ? total.net / total.revenue : null,
    blendedMarginPct: netSales > 0 ? ((netSales - total.productCost) / netSales) * 100 : null,
  };
}

// ------------------------------------------------------------ a year ago

/** One day of the Wynik table with its matched day a year back (lib/daily-net/calc NetRow), as the comparison reads it. */
export interface YearAgoRow {
  date: string;
  revenue: number | null;
  partial: boolean;
  spend: { total: number; hasData: boolean };
  ly: { date: string; revenue: number | null; spend: { total: number; hasData: boolean } };
}

export type NetProfitYearAgo =
  | {
      status: "ok";
      /** "full": every day with sales this year has its match; "matched": only days with sales in both years. */
      basis: "full" | "matched";
      /** Days compared (sales in both years). */
      days: number;
      cur: ProfitTotals;
      ly: ProfitTotals;
      /** cur.net - ly.net. */
      diff: number;
      /** diff / ly.net; null unless last year's net is above zero. */
      pct: number | null;
      /** First and last matched day last year. */
      lyFrom: string;
      lyTo: string;
    }
  /** No sales from last year in the panel. */
  | { status: "no-sales" }
  /** Sales last year, but no ad costs: last year's "net" would leave the ads out. */
  | { status: "no-ads"; days: number };

/**
 * This period's net profit against the matched days a year back (the
 * table's "Rok temu" days), with today's margins and rates on both sides -
 * the point is what changed in the business, not in the settings. Only
 * days with shop sales in both years are compared (as the KPI tiles do), so
 * a shop history that starts mid-period doesn't read as growth. Null until
 * the default margin is set.
 */
export function netProfitYearAgo(
  rows: readonly YearAgoRow[],
  mixes: Readonly<Record<string, ProfitMix | undefined>>,
  settings: NetProfitSettings
): NetProfitYearAgo | null {
  if (settings.marginPct === null || !(settings.marginPct > 0)) return null;
  const s = { ...settings, marginPct: settings.marginPct };
  const done = rows.filter((r) => !r.partial);
  const both = done.filter((r) => r.revenue !== null && r.ly.revenue !== null);
  if (both.length === 0) return { status: "no-sales" };
  // A day with no ad rows last year may simply have had no ads; but no ad
  // data on any of the days means the costs aren't in the panel at all.
  if (!both.some((r) => r.ly.spend.hasData)) return { status: "no-ads", days: both.length };
  const cur = sumProfits(both.map((r) => dayProfit(r.revenue ?? 0, r.spend.total, mixes[r.date], s)));
  const ly = sumProfits(both.map((r) => dayProfit(r.ly.revenue ?? 0, r.ly.spend.total, mixes[r.ly.date], s)));
  const curDays = done.filter((r) => r.revenue !== null).length;
  const lyDays = done.filter((r) => r.ly.revenue !== null).length;
  const lyDates = both.map((r) => r.ly.date).sort();
  const diff = cur.net - ly.net;
  return {
    status: "ok",
    basis: both.length === curDays && both.length === lyDays ? "full" : "matched",
    days: both.length,
    cur,
    ly,
    diff,
    pct: ly.net > 0 ? diff / ly.net : null,
    lyFrom: lyDates[0],
    lyTo: lyDates[lyDates.length - 1],
  };
}

// ------------------------------------------------------------------ words

/** "1,5%" / "23%" */
export function pctPl(n: number, digits = 1): string {
  return `${n.toLocaleString("pl-PL", { maximumFractionDigits: digits })}%`;
}

/** Polish count noun: 1 produkt, 2-4 produkty, 5+ produktów (12-14 produktów). */
export function pluralPl(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const tens = n % 100;
  return n % 10 >= 2 && n % 10 <= 4 && (tens < 12 || tens > 14) ? few : many;
}

/** The plain line under the number: how it is computed, with this shop's rates. */
export function formulaText(s: NetProfitSettings & { marginPct: number }): string {
  const parts = [`przychód${s.vatPct > 0 ? ` bez VAT (${pctPl(s.vatPct)})` : ""} × marża`];
  if (s.returnPct > 0) parts.push(`zwroty (${pctPl(s.returnPct)})`);
  if (s.feePct > 0) parts.push(`prowizje płatności (${pctPl(s.feePct)})`);
  parts.push("wszystkie reklamy");
  return `Zysk netto = ${parts.join(" − ")}.`;
}

/** The longer "Jak to liczymy": one sentence per part, with this shop's rates. */
export function methodNotes(s: NetProfitSettings & { marginPct: number }): string[] {
  return [
    s.vatPct > 0
      ? `Sklep przesyła sprzedaż brutto, więc najpierw odejmujemy VAT (${pctPl(s.vatPct)}). Sprzedajesz dużo za granicę albo kwoty są netto? Zmień stawkę w ustawieniach niżej.`
      : "Kwoty ze sklepu traktujemy jako netto (VAT 0%).",
    "Marża to zysk na towarze ze sprzedaży netto: najpierw marże z pliku dla produktów, które w nim są, potem marża domyślna dla reszty.",
    s.returnPct > 0
      ? `Zwroty: ${pctPl(s.returnPct)} sprzedaży wraca. Towar wraca na magazyn, więc tracimy marżę z tych zamówień (bez kosztów przesyłki).`
      : "Zwrotów nie liczymy - wpisz ich średni procent w ustawieniach, jeśli są.",
    s.feePct > 0
      ? `Prowizje płatności: ${pctPl(s.feePct)} wartości każdego zamówienia, także zwróconego - operatorzy płatności zwykle nie oddają prowizji.`
      : "Prowizji płatności nie liczymy - wpisz stawkę operatora (np. 1,5%), jeśli płacisz od zamówienia.",
    "Reklamy: wszystkie kanały z tabeli niżej. Dni bez sprzedaży ze sklepu nie liczą się ani jako zysk, ani jako strata; dzisiejszy, niepełny dzień jest poza sumą.",
  ];
}

/** How the file's margins met this period's products (lib/net-profit/margins MatchSummary). */
export interface CoverageInput {
  detailDays: number;
  totalDays: number;
  productCount: number;
  matchedCount: number;
  productRevenue: number;
  matchedRevenue: number;
}

/** One sentence on where the margins came from in this period. */
export function coverageText(c: CoverageInput | null, marginPct: number, hasRules: boolean): string {
  const def = `marża domyślna ${pctPl(marginPct)}`;
  if (!c || c.detailDays === 0 || c.productCount === 0) {
    return hasRules
      ? `Sklep przesyła sprzedaż bez podziału na produkty, więc marże z pliku jeszcze nie działają - liczymy z marży domyślnej ${pctPl(marginPct)}.`
      : `Cała sprzedaż z marżą domyślną ${pctPl(marginPct)}.`;
  }
  const n = c.productCount;
  const products = `${n} ${pluralPl(n, "produktu", "produktów", "produktów")}`;
  const someDaysWhole = c.detailDays < c.totalDays;
  if (!hasRules) {
    return `Sklep przesyła sprzedaż ${products} - wgraj plik z marżami, żeby liczyć je osobno. Na razie wszędzie ${def}.`;
  }
  if (c.matchedCount === 0) {
    return `Żaden z ${products} sprzedanych w tym okresie nie ma marży w pliku - sprawdź, czy nazwy są takie jak w sklepie. Liczymy z marży domyślnej ${pctPl(marginPct)}.`;
  }
  if (c.matchedCount === n) {
    return `Marże z pliku dla wszystkich ${products}.${someDaysWhole ? ` Dni bez podziału na produkty: ${def}.` : ""}`;
  }
  const share = c.productRevenue > 0 ? Math.round((c.matchedRevenue / c.productRevenue) * 100) : 0;
  return `Marże z pliku: ${c.matchedCount} z ${products} (${share}% sprzedaży). Pozostałe${someDaysWhole ? " i dni bez podziału na produkty" : ""}: ${def}.`;
}

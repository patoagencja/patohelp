// Per-product and per-category margins for "Zysk netto" on Wynik dzień po
// dniu: reading the margins CSV, checking every row, and matching the rules
// to the product names the shop sends (shop_sales_daily.product).
//
// Pure and import-free on purpose: lib/net-profit/margins.test.ts runs this
// file directly under `node --test` with type stripping, which can't resolve
// the "@/..." alias or extension-less relative imports. The browser parses
// the file with it for the preview, and the Server Action checks the parsed
// rules with it again (never trusting what the browser sent).
//
// How a product finds its margin, plainly:
// 1. a row with its name (or with a SKU equal to the name the shop sends);
// 2. otherwise its category's margin, when the file puts the product in a
//    category (a "produkt;kategoria" row, margin left empty, or a product
//    row that also names its category);
// 3. otherwise the shop's default margin (lib/net-profit/calc.ts).
// The shop's feed carries product names only - no SKU, no category - so a
// category margin needs that mapping in the file; the preview says so.

/** Rows one file may carry: a big catalogue, still a small stored payload. */
export const MAX_RULES = 5000;
/** The shop sends names of at most 80 characters (lib/shop/parse PRODUCT_MAX): a longer one never matches. */
export const MAX_PRODUCT = 80;
export const MAX_SKU = 64;
export const MAX_CATEGORY = 80;
/** Upload cap in the browser; a 5000-row file is ~200 kB. */
export const MAX_CSV_BYTES = 1_000_000;

export interface MarginRule {
  product?: string;
  sku?: string;
  category?: string;
  /** Gross margin on net sales, 0..100. null = the row only puts a product in `category`. */
  marginPct: number | null;
}

export type MarginField = "product" | "sku" | "category" | "margin";

export const MARGIN_COLUMN_LABEL: Record<MarginField, string> = {
  product: "produkt",
  sku: "sku",
  category: "kategoria",
  margin: "marza",
};

export interface RowIssue {
  /** 1-based line of the file (or rule number for already parsed rules). */
  line: number;
  message: string;
}

export interface MarginParse {
  /** False when the file can't be used at all (empty, no header, too long). */
  ok: boolean;
  /** Why, when !ok. */
  error?: string;
  /** Rows that passed, duplicates folded. */
  rules: MarginRule[];
  /** Rows left out, each with its line and reason. */
  errors: RowIssue[];
  /** Things that work but may not do what was meant. */
  warnings: string[];
  /** Columns recognised in the header, in file order. */
  columns: MarginField[];
  /** Data rows read (empty lines skipped). */
  rows: number;
}

// ------------------------------------------------------------------ keys

/**
 * Matching key for a product name, SKU or category: Unicode-composed,
 * inner whitespace collapsed, trimmed, lower-cased - the shop feed stores
 * names the same way (lib/shop/parse normalizeProduct), and "Film od
 * Mikołaja" from the shop must meet "film od mikołaja " from a spreadsheet.
 */
export function matchKey(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("pl");
}

/** Display form of a name: composed and whitespace-collapsed, case kept. */
export function cleanName(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim();
}

// --------------------------------------------------------------- numbers

/**
 * A margin as typed in a sheet: "45", "45%", "45,5", "45.5 %", or a
 * fraction a spreadsheet exported from a percent-formatted cell ("0,45" -
 * a value between 0 and 1 without a "%" sign is read as a fraction, since
 * a gross margin under 1% isn't a real one). Returns percent, two decimals.
 */
export function parseMarginPct(input: string): { ok: true; pct: number } | { ok: false; message: string } {
  const raw = input.trim();
  const hasSign = raw.endsWith("%");
  const s = raw.replace(/%$/, "").replace(/[\s\u00a0]/g, "");
  if (!/^-?\d+([.,]\d+)?$/.test(s)) return { ok: false, message: `marża „${raw}” to nie liczba` };
  let n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return { ok: false, message: `marża „${raw}” to nie liczba` };
  if (!hasSign && n > 0 && n < 1) n *= 100;
  n = Math.round(n * 100) / 100;
  if (n < 0 || n > 100) return { ok: false, message: `marża ${raw.replace(/%$/, "")}% - podaj wartość od 0 do 100` };
  return { ok: true, pct: n };
}

/** "45" / "45,5" for messages and the preview. */
export function pctText(pct: number): string {
  return `${pct.toLocaleString("pl-PL", { maximumFractionDigits: 2 })}%`;
}

// ------------------------------------------------------------------- CSV

// Header names (lower-case, no diacritics, "%" and brackets dropped) -> field.
const HEADER_ALIASES: Record<string, MarginField> = {
  produkt: "product",
  nazwa: "product",
  nazwa_produktu: "product",
  product: "product",
  product_name: "product",
  name: "product",
  sku: "sku",
  kod: "sku",
  kod_produktu: "sku",
  symbol: "sku",
  indeks: "sku",
  item_id: "sku",
  kategoria: "category",
  kategoria_produktu: "category",
  grupa: "category",
  category: "category",
  marza: "margin",
  marza_brutto: "margin",
  marza_pct: "margin",
  marza_proc: "margin",
  marza_procent: "margin",
  margin: "margin",
  margin_pct: "margin",
  gross_margin: "margin",
};

function headerKey(cell: string): string {
  return cell
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLowerCase()
    .replace(/[%()[\]]/g, " ")
    .trim()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * CSV text -> rows of cells, RFC 4180 quoting ("a;b", "say ""hi""", line
 * breaks inside quotes), \n / \r\n / \r endings. Each row keeps the 1-based
 * line it starts on. (The same reader as lib/shop/parse splitCsv - copied,
 * because a tested file can't import another.)
 */
export function splitCsv(text: string, delimiter: string): Array<{ line: number; cells: string[] }> {
  const out: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === "") {
      quoted = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      cells.push(cell);
      out.push({ line: rowLine, cells });
      cells = [];
      cell = "";
      line++;
      rowLine = line;
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || cells.length > 0) {
    cells.push(cell);
    out.push({ line: rowLine, cells });
  }
  return out;
}

// ------------------------------------------------------------- checking

type RawRow = { line: number; product: string; sku: string; category: string; margin: string | number | null };

interface Seen {
  line: number;
  marginPct: number | null;
  category: string;
}

/**
 * The checks every row goes through, from the file or from the Server
 * Action's payload: an identifier, a margin (or a category to put the
 * product in), lengths the shop's names can match, no contradicting
 * duplicates. Identical repeats are folded silently.
 */
function checkRows(rows: readonly RawRow[]): { rules: MarginRule[]; errors: RowIssue[]; warnings: string[] } {
  const rules: MarginRule[] = [];
  const errors: RowIssue[] = [];
  const seen = new Map<string, Seen>();

  for (const r of rows) {
    const product = cleanName(r.product);
    const sku = cleanName(r.sku);
    const category = cleanName(r.category);
    const fail = (message: string) => errors.push({ line: r.line, message });

    if (!product && !sku && !category) {
      fail("brak produktu, SKU i kategorii");
      continue;
    }
    if (product.length > MAX_PRODUCT) {
      fail(`nazwa produktu ma ${product.length} znaków - sklep przesyła nazwy do ${MAX_PRODUCT}, więc się nie dopasuje`);
      continue;
    }
    if (sku.length > MAX_SKU) {
      fail(`SKU dłuższe niż ${MAX_SKU} znaki`);
      continue;
    }
    if (category.length > MAX_CATEGORY) {
      fail(`nazwa kategorii dłuższa niż ${MAX_CATEGORY} znaków`);
      continue;
    }

    let marginPct: number | null = null;
    const marginRaw = r.margin === null ? "" : typeof r.margin === "number" ? String(r.margin) : r.margin.trim();
    if (marginRaw === "") {
      // Empty margin: fine only as "this product belongs to that category".
      if (!(product || sku) || !category) {
        fail("brak marży");
        continue;
      }
    } else if (typeof r.margin === "number") {
      if (!Number.isFinite(r.margin) || r.margin < 0 || r.margin > 100) {
        fail(`marża ${marginRaw}% - podaj wartość od 0 do 100`);
        continue;
      }
      marginPct = Math.round(r.margin * 100) / 100;
    } else {
      const parsed = parseMarginPct(marginRaw);
      if (!parsed.ok) {
        fail(parsed.message);
        continue;
      }
      marginPct = parsed.pct;
    }

    // The identities this row claims. A category-only row is the category's margin.
    const keys = product || sku
      ? [product ? `p:${matchKey(product)}` : null, sku ? `s:${matchKey(sku)}` : null].filter((k): k is string => k !== null)
      : [`c:${matchKey(category)}`];
    const catKey = matchKey(category);
    let repeats = 0;
    let clash: string | null = null;
    for (const k of keys) {
      const hit = seen.get(k);
      if (!hit) continue;
      if (hit.marginPct === marginPct && hit.category === catKey) {
        repeats += 1;
        continue;
      }
      const who = k.startsWith("p:") ? `produkt „${product}”` : k.startsWith("s:") ? `SKU „${sku}”` : `kategoria „${category}”`;
      const before = hit.marginPct !== null ? `z marżą ${pctText(hit.marginPct)}` : "bez marży";
      clash = `${who} był już w wierszu ${hit.line} (${before}) - zostaw jeden wiersz`;
      break;
    }
    if (clash) {
      fail(clash);
      continue;
    }
    // The same row again (every identity already known, same values): fold it.
    if (repeats === keys.length) continue;
    for (const k of keys) if (!seen.has(k)) seen.set(k, { line: r.line, marginPct, category: catKey });

    const rule: MarginRule = { marginPct };
    if (product) rule.product = product;
    if (sku) rule.sku = sku;
    if (category) rule.category = category;
    rules.push(rule);
  }

  return { rules, errors, warnings: categoryWarnings(rules) };
}

const listNames = (names: string[]) =>
  names.length <= 3 ? names.map((n) => `„${n}”`).join(", ") : `${names.slice(0, 3).map((n) => `„${n}”`).join(", ")} i ${names.length - 3} innych`;

/** Categories that can't do anything: no margin for their products, or no products for their margin. */
function categoryWarnings(rules: readonly MarginRule[]): string[] {
  const priced = new Map<string, string>();
  const assigned = new Map<string, string>();
  const waiting = new Map<string, string>();
  for (const r of rules) {
    if (!r.category) continue;
    const k = matchKey(r.category);
    if (!r.product && !r.sku) {
      if (r.marginPct !== null) priced.set(k, r.category);
      continue;
    }
    assigned.set(k, r.category);
    if (r.marginPct === null) waiting.set(k, r.category);
  }
  const out: string[] = [];
  const noMargin = [...waiting].filter(([k]) => !priced.has(k)).map(([, name]) => name);
  if (noMargin.length) {
    out.push(
      `${noMargin.length === 1 ? "Kategoria" : "Kategorie"} ${listNames(noMargin)} ${noMargin.length === 1 ? "nie ma" : "nie mają"} marży w pliku - ${noMargin.length === 1 ? "jej" : "ich"} produkty dostaną marżę domyślną.`
    );
  }
  const noProducts = [...priced].filter(([k]) => !assigned.has(k)).map(([, name]) => name);
  if (noProducts.length) {
    out.push(
      `Sklep nie przesyła kategorii, więc marża kategorii ${listNames(noProducts)} zadziała dopiero dla produktów przypisanych do ${noProducts.length === 1 ? "niej" : "nich"} w pliku (wiersze „produkt;kategoria” z pustą marżą).`
    );
  }
  return out;
}

/**
 * Reads a margins CSV: a header row naming the columns (any order; produkt
 * and/or sku and/or kategoria, plus marza), then one row per product or
 * category. Delimiter ";" (Polish Excel), tab or "," - whichever the header
 * uses. Bad rows are listed with their line and left out; the file as a
 * whole fails only when nothing in it can be used.
 */
export function parseMarginsCsv(input: string): MarginParse {
  const empty = (error: string, columns: MarginField[] = [], rows = 0): MarginParse => ({
    ok: false,
    error,
    rules: [],
    errors: [],
    warnings: [],
    columns,
    rows,
  });
  const text = input.replace(/^\uFEFF/, "");
  const firstLine = /^.*\S.*$/m.exec(text)?.[0];
  if (!firstLine) return empty("Plik jest pusty.");
  const delimiter = firstLine.includes(";") ? ";" : firstLine.includes("\t") ? "\t" : ",";

  const all = splitCsv(text, delimiter).filter((r) => r.cells.some((c) => c.trim() !== ""));
  const header = all[0];
  const fields = header.cells.map((c) => HEADER_ALIASES[headerKey(c)] ?? null);
  const columns = fields.filter((f): f is MarginField => f !== null);
  const example = "Pierwszy wiersz to nazwy kolumn, np. produkt;marza (albo sku;marza, kategoria;marza).";
  if (!columns.length) return empty(`Nie widzę nagłówka. ${example}`);
  const dup = columns.find((c, i) => columns.indexOf(c) !== i);
  if (dup) return empty(`Kolumna „${MARGIN_COLUMN_LABEL[dup]}” występuje w nagłówku dwa razy.`, columns);
  if (!columns.includes("margin")) return empty(`Brak kolumny „marza”. ${example}`, columns);
  if (!columns.some((c) => c !== "margin")) return empty(`Brak kolumny „produkt”, „sku” ani „kategoria”. ${example}`, columns);

  const data = all.slice(1);
  if (!data.length) return empty("Plik ma tylko nagłówek - brak wierszy z marżami.", columns);
  if (data.length > MAX_RULES) {
    return empty(`Plik ma ${data.length} wierszy, a mieści się ${MAX_RULES}. Zostaw najważniejsze produkty albo marże kategorii.`, columns, data.length);
  }

  const shapeErrors: RowIssue[] = [];
  const raw: RawRow[] = [];
  for (const row of data) {
    if (row.cells.length > fields.length && row.cells.slice(fields.length).some((c) => c.trim())) {
      shapeErrors.push({
        line: row.line,
        message:
          delimiter === ","
            ? "więcej pól niż kolumn - marżę z przecinkiem ujmij w cudzysłów albo zapisz plik ze średnikami"
            : "więcej pól niż kolumn w nagłówku",
      });
      continue;
    }
    const cell = (f: MarginField) => {
      const i = fields.indexOf(f);
      return i < 0 ? "" : (row.cells[i] ?? "").trim();
    };
    raw.push({ line: row.line, product: cell("product"), sku: cell("sku"), category: cell("category"), margin: cell("margin") });
  }

  const checked = checkRows(raw);
  const errors = [...shapeErrors, ...checked.errors].sort((a, b) => a.line - b.line);
  if (!checked.rules.length) {
    return { ok: false, error: "Żaden wiersz nie ma poprawnej marży - popraw plik i wgraj go jeszcze raz.", rules: [], errors, warnings: [], columns, rows: data.length };
  }
  return { ok: true, rules: checked.rules, errors, warnings: checked.warnings, columns, rows: data.length };
}

/**
 * The Server Action's check of rules the browser parsed: the same row
 * checks, so a hand-made POST can't store what the file reader would have
 * refused. Any problem rejects the whole save.
 */
export function validateRules(input: readonly unknown[]): { ok: true; rules: MarginRule[] } | { ok: false; error: string } {
  if (input.length === 0) return { ok: false, error: "Brak marż do zapisania." };
  if (input.length > MAX_RULES) return { ok: false, error: `Najwyżej ${MAX_RULES} marż naraz.` };
  const raw: RawRow[] = [];
  for (let i = 0; i < input.length; i++) {
    const r = input[i] as Partial<Record<keyof MarginRule, unknown>> | null;
    const str = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : null);
    const product = str(r?.product);
    const sku = str(r?.sku);
    const category = str(r?.category);
    const m = r?.marginPct;
    if (!r || typeof r !== "object" || product === null || sku === null || category === null || !(m === null || typeof m === "number")) {
      return { ok: false, error: `Marża nr ${i + 1}: nieprawidłowe dane - wgraj plik jeszcze raz.` };
    }
    raw.push({ line: i + 1, product, sku, category, margin: m });
  }
  const checked = checkRows(raw);
  if (checked.errors.length) {
    const e = checked.errors[0];
    return { ok: false, error: `Marża nr ${e.line}: ${e.message}.` };
  }
  return { ok: true, rules: checked.rules };
}

// --------------------------------------------------------------- matching

export type MarginVia = "product" | "sku" | "category";

export interface MarginIndex {
  byProduct: Map<string, number>;
  bySku: Map<string, number>;
  /** Product or SKU key -> category key. */
  categoryOf: Map<string, string>;
  byCategory: Map<string, number>;
  size: number;
}

export function buildMarginIndex(rules: readonly MarginRule[]): MarginIndex {
  const index: MarginIndex = { byProduct: new Map(), bySku: new Map(), categoryOf: new Map(), byCategory: new Map(), size: rules.length };
  for (const r of rules) {
    const p = r.product ? matchKey(r.product) : "";
    const s = r.sku ? matchKey(r.sku) : "";
    const c = r.category ? matchKey(r.category) : "";
    if (!p && !s) {
      if (c && r.marginPct !== null) index.byCategory.set(c, r.marginPct);
      continue;
    }
    if (r.marginPct !== null) {
      if (p) index.byProduct.set(p, r.marginPct);
      if (s) index.bySku.set(s, r.marginPct);
    }
    if (c) {
      if (p) index.categoryOf.set(p, c);
      if (s) index.categoryOf.set(s, c);
    }
  }
  return index;
}

/**
 * The margin for one product name from the shop, or null (the default
 * applies). Its own row first - by name, then by a SKU equal to the name
 * (shops that send their product code as the name) - then its category's.
 */
export function marginFor(index: MarginIndex, product: string): { marginPct: number; via: MarginVia } | null {
  const k = matchKey(product);
  if (!k) return null;
  const own = index.byProduct.get(k);
  if (own !== undefined) return { marginPct: own, via: "product" };
  const bySku = index.bySku.get(k);
  if (bySku !== undefined) return { marginPct: bySku, via: "sku" };
  const cat = index.categoryOf.get(k);
  const catMargin = cat !== undefined ? index.byCategory.get(cat) : undefined;
  if (catMargin !== undefined) return { marginPct: catMargin, via: "category" };
  return null;
}

/** One shop sales row as the mix needs it (grosze). */
export interface ProductSaleRow {
  date: string;
  /** '' = the day was sent without a product split. */
  product: string;
  revenue: number;
}

/**
 * Per day, the part of revenue that has a margin of its own from the file,
 * and the gross profit on it (revenue x margin, still VAT-inclusive -
 * lib/net-profit/calc strips VAT from the whole day at once). Everything
 * else that day gets the default margin. Days without a product split, or
 * without any matched product, are left out.
 */
export interface DayMix {
  ruledRevenue: number;
  ruledProfit: number;
}

export function dayMixes(rows: readonly ProductSaleRow[], index: MarginIndex): Record<string, DayMix> {
  const out: Record<string, DayMix> = {};
  if (!index.size) return out;
  const cache = new Map<string, number | null>();
  for (const r of rows) {
    if (!r.product || !r.revenue) continue;
    let m = cache.get(r.product);
    if (m === undefined) {
      m = marginFor(index, r.product)?.marginPct ?? null;
      cache.set(r.product, m);
    }
    if (m === null) continue;
    const d = (out[r.date] ??= { ruledRevenue: 0, ruledProfit: 0 });
    d.ruledRevenue += r.revenue;
    d.ruledProfit += (r.revenue * m) / 100;
  }
  return out;
}

export interface ProductMatch {
  name: string;
  revenue: number;
  marginPct: number | null;
  via: MarginVia | null;
}

export interface MatchSummary {
  /** Days in the rows sent with a product split / without one. */
  detailDays: number;
  totalDays: number;
  /** Distinct products sold. */
  productCount: number;
  matchedCount: number;
  /** Revenue of all products / of those with a margin from the file (grosze). */
  productRevenue: number;
  matchedRevenue: number;
  /** Products without a margin from the file, by revenue (highest first), at most `limit`. */
  unmatched: ProductMatch[];
  /** Every product by revenue, at most `limit` (the template download). */
  top: ProductMatch[];
}

/** How the file's margins meet the products sold in `rows` - for the page's coverage line. */
export function matchSummary(rows: readonly ProductSaleRow[], index: MarginIndex, limit = 200): MatchSummary {
  const byProduct = new Map<string, { name: string; revenue: number }>();
  const days = new Map<string, boolean>();
  for (const r of rows) {
    days.set(r.date, (days.get(r.date) ?? false) || r.product !== "");
    if (!r.product) continue;
    const k = matchKey(r.product);
    const hit = byProduct.get(k);
    if (hit) hit.revenue += r.revenue;
    else byProduct.set(k, { name: cleanName(r.product), revenue: r.revenue });
  }
  const all: ProductMatch[] = [...byProduct.values()]
    .map((p) => {
      const m = index.size ? marginFor(index, p.name) : null;
      return { name: p.name, revenue: p.revenue, marginPct: m?.marginPct ?? null, via: m?.via ?? null };
    })
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name, "pl"));
  const matched = all.filter((p) => p.marginPct !== null);
  return {
    detailDays: [...days.values()].filter(Boolean).length,
    totalDays: days.size,
    productCount: all.length,
    matchedCount: matched.length,
    productRevenue: all.reduce((a, p) => a + p.revenue, 0),
    matchedRevenue: matched.reduce((a, p) => a + p.revenue, 0),
    unmatched: all.filter((p) => p.marginPct === null).slice(0, limit),
    top: all.slice(0, limit),
  };
}

/** A starter file: the shop's products, margin left to fill in. ";" for Polish Excel. */
export function templateCsv(products: readonly string[]): string {
  const esc = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = ["produkt;marza", ...products.map((p) => `${esc(p)};`)];
  if (!products.length) lines.push("Przykładowy produkt;45", "Inny produkt;38,5");
  return `${lines.join("\r\n")}\r\n`;
}

// ---------------------------------------------------------- product table

/** A product with a margin of its own from the file, as the product table shows it. */
export interface RuledProduct {
  name: string;
  /** Gross revenue (grosze). */
  revenue: number;
  marginPct: number;
  via: MarginVia;
}

/**
 * The products sold in `rows`, as "Zysk na produktach" needs them: those
 * with a margin of their own from the file, most profitable first (the
 * first `limit`; the rest summed), and what gets the default margin -
 * products the file doesn't have and days sent without a product split.
 * Profit here is still revenue x margin, VAT-inclusive, as in dayMixes;
 * lib/net-profit/breakdown takes VAT off and applies the default margin.
 */
export interface ProductMix {
  top: RuledProduct[];
  /** File-margin products beyond `limit`: how many, their revenue, and revenue x margin. */
  moreRuled: { count: number; revenue: number; profit: number } | null;
  /** Products without a margin in the file. */
  unmatched: { count: number; revenue: number };
  /** Revenue of days sent as one total, without a product split. */
  unsplit: number;
}

export function productMix(rows: readonly ProductSaleRow[], index: MarginIndex, limit = 8): ProductMix {
  const byProduct = new Map<string, { name: string; revenue: number }>();
  let unsplit = 0;
  for (const r of rows) {
    if (!r.product) {
      unsplit += r.revenue;
      continue;
    }
    const k = matchKey(r.product);
    const hit = byProduct.get(k);
    if (hit) hit.revenue += r.revenue;
    else byProduct.set(k, { name: cleanName(r.product), revenue: r.revenue });
  }
  const ruled: RuledProduct[] = [];
  const unmatched = { count: 0, revenue: 0 };
  for (const p of byProduct.values()) {
    const m = index.size ? marginFor(index, p.name) : null;
    if (m) ruled.push({ name: p.name, revenue: p.revenue, marginPct: m.marginPct, via: m.via });
    else {
      unmatched.count += 1;
      unmatched.revenue += p.revenue;
    }
  }
  // Most profit first: VAT divides every row alike, so revenue x margin orders them.
  ruled.sort(
    (a, b) => b.revenue * b.marginPct - a.revenue * a.marginPct || b.revenue - a.revenue || a.name.localeCompare(b.name, "pl")
  );
  // A product whose refunds outweigh its sales is no "top" product.
  const top = ruled.filter((p) => p.revenue > 0).slice(0, Math.max(0, limit));
  const shown = new Set(top);
  const more = ruled.filter((p) => !shown.has(p));
  return {
    top,
    moreRuled: more.length
      ? {
          count: more.length,
          revenue: more.reduce((a, p) => a + p.revenue, 0),
          profit: more.reduce((a, p) => a + (p.revenue * p.marginPct) / 100, 0),
        }
      : null,
    unmatched,
    unsplit,
  };
}

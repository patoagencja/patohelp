// "Zapytaj nas": a client asks the agency a question right from the card it
// is about (a KPI tile, the main chart, a campaign row, an alert). The
// question travels with its context - page, card, metric, date range,
// campaign or alert - so the agency can open the very same view.
//
// Everything here is pure and import-free: the sheet (browser), the Server
// Actions and the unit tests (Node's type stripping) share it, so a limit or
// a message is defined exactly once. The SQL side
// (migration 0052_client_questions.sql) repeats the limits.

export const ASK_MIGRATION = "0052_client_questions.sql";

export const QUESTION_MIN = 3;
export const QUESTION_MAX = 1000;
export const NOTE_MAX = 1000;
/** Questions one client may send per Warsaw calendar day. */
export const DAILY_LIMIT = 10;
/** The same text again within this window is a double tap, not a new question. */
export const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

export const CARD_KINDS = ["kpi", "chart", "campaign", "alert", "page"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export const QUESTION_STATUSES = ["open", "answered"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const STATUS_LABEL: Record<QuestionStatus, string> = {
  open: "Czeka na odpowiedź",
  answered: "Odpisaliśmy",
};

const PROVIDERS = ["meta_ads", "google_ads", "tiktok_ads"] as const;
const PROVIDER_LABEL: Record<(typeof PROVIDERS)[number], string> = {
  meta_ads: "Meta",
  google_ads: "Google",
  tiktok_ads: "TikTok",
};

/** What a card hands to the sheet: which thing on the page the question is about. */
export interface AskTarget {
  card: CardKind;
  /** "Wydatki", "Wizyty dzień po dniu", a campaign's name, an alert's headline. */
  label: string;
  metric?: string | null;
  campaignId?: string | null;
  provider?: string | null;
  alertId?: string | null;
}

export interface AskRange {
  /** A preset from lib/dashboard/ranges.ts ("30d", "month"...). */
  key: string | null;
  /** Custom range, yyyy-MM-dd (both or neither). */
  from: string | null;
  to: string | null;
}

/** What is stored in client_questions.context and drives the deep link. */
export interface AskContext {
  /** The page under the client's slug: "" = Przegląd, "reklamy", "alerty". */
  page: string;
  card: CardKind;
  label: string;
  metric: string | null;
  campaignId: string | null;
  provider: string | null;
  alertId: string | null;
  range: AskRange | null;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

// ------------------------------------------------------------------ pages

/** Pages that read ?range= / ?from=&to= (they default to the last 30 days). */
const RANGE_PAGES = new Set(["", "reklamy", "kreacje", "sprzedaz", "raport", "wynik"]);
export const DEFAULT_RANGE_KEY = "30d";

const PAGE_LABEL: Record<string, string> = {
  "": "Przegląd",
  reklamy: "Reklamy",
  kreacje: "Kreacje",
  alerty: "Alerty",
  witryna: "Witryna",
  sprzedaz: "Sprzedaż",
  wynik: "Wynik",
  raport: "Raport",
  dzis: "Dziś",
  kalendarz: "Kalendarz",
  sezon: "Sezon",
  newsy: "Newsy",
  slowniczek: "Słowniczek",
  akceptacja: "Do akceptacji",
  polaczenia: "Połączenia",
  settings: "Ustawienia",
};

const PAGE_SEGMENT = /^[a-z0-9-]{1,40}$/;

export function pageLabel(page: string): string {
  if (page in PAGE_LABEL) return PAGE_LABEL[page];
  return page ? page.charAt(0).toUpperCase() + page.slice(1).replace(/-/g, " ") : PAGE_LABEL[""];
}

export function pageHasRange(page: string): boolean {
  return RANGE_PAGES.has(page);
}

/**
 * The first segment under the client's slug ("/dre/reklamy/x" -> "reklamy",
 * "/dre" -> ""). null when the path isn't inside this client's panel.
 */
export function pageOf(pathname: string, slug: string): string | null {
  const parts = pathname.split("?")[0].split("#")[0].split("/").filter(Boolean);
  if (!parts.length || decodeSegment(parts[0]) !== slug) return null;
  const page = parts[1] ? decodeSegment(parts[1]).toLowerCase() : "";
  return page === "" || PAGE_SEGMENT.test(page) ? page : null;
}

function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ------------------------------------------------------------------ ranges

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RANGE_KEY = /^[a-z0-9_]{1,16}$/;

function realDate(s: unknown): s is string {
  if (typeof s !== "string" || !ISO_DATE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/**
 * The range a page shows, read from its query string the way the page reads
 * it: a valid from/to pair wins, then ?range=, then the page's default (the
 * last 30 days on pages with a date picker, nothing elsewhere).
 */
export function rangeFromSearch(search: string, page: string): AskRange | null {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const from = q.get("from");
  const to = q.get("to");
  if (realDate(from) && realDate(to) && from <= to) return { key: null, from, to };
  const key = q.get("range");
  if (key && RANGE_KEY.test(key)) return { key, from: null, to: null };
  return pageHasRange(page) ? { key: DEFAULT_RANGE_KEY, from: null, to: null } : null;
}

function ddmm(iso: string, withYear: boolean): string {
  const [y, m, d] = iso.split("-");
  return withYear ? `${Number(d)}.${m}.${y}` : `${Number(d)}.${m}`;
}

/**
 * "Ostatnie 30 dni" for a preset (labels from lib/dashboard/ranges.ts),
 * "1.12 - 31.12.2026" for a custom range. null when there is no range.
 */
export function rangeText(range: AskRange | null, presets: Readonly<Record<string, string>>): string | null {
  if (!range) return null;
  if (range.from && range.to) {
    if (range.from === range.to) return ddmm(range.from, true);
    const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
    return `${ddmm(range.from, !sameYear)} - ${ddmm(range.to, true)}`;
  }
  if (range.key) return presets[range.key] ?? range.key;
  return null;
}

// ---------------------------------------------------------------- context

/** One line, trimmed, no control characters, at most `max` characters. */
export function oneLine(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const v = s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v;
}

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = oneLine(v, max);
  return s ? s : null;
};
const token = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= max && /^[A-Za-z0-9_:.\-|]+$/.test(v) ? v : null;

function isCardKind(v: unknown): v is CardKind {
  return typeof v === "string" && (CARD_KINDS as readonly string[]).includes(v);
}

/**
 * A context from the browser (or from the table), cut down to the fields
 * and shapes this feature knows. Anything unknown is dropped; null when the
 * essentials (a known card kind and a page under the client) are missing.
 * The deep link is built from these pieces only, so a crafted context can
 * never point the agency's e-mail anywhere but the client's own panel.
 */
export function sanitizeContext(raw: unknown): AskContext | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isCardKind(r.card)) return null;
  const page = typeof r.page === "string" ? r.page.toLowerCase() : null;
  if (page === null || (page !== "" && !PAGE_SEGMENT.test(page))) return null;

  let range: AskRange | null = null;
  if (r.range && typeof r.range === "object" && !Array.isArray(r.range)) {
    const g = r.range as Record<string, unknown>;
    if (realDate(g.from) && realDate(g.to) && g.from <= g.to) {
      range = { key: null, from: g.from, to: g.to };
    } else if (typeof g.key === "string" && RANGE_KEY.test(g.key)) {
      range = { key: g.key, from: null, to: null };
    }
  }

  const provider =
    typeof r.provider === "string" && (PROVIDERS as readonly string[]).includes(r.provider) ? r.provider : null;
  const campaign = r.card === "campaign";
  const alert = r.card === "alert";
  return {
    page,
    card: r.card,
    label: str(r.label, 160) ?? "",
    metric: token(r.metric, 40),
    campaignId: campaign ? token(r.campaignId, 100) : null,
    provider: campaign ? provider : null,
    alertId: alert ? str(r.alertId, 200) : null,
    range,
  };
}

/** The context the sheet attaches: the card's target plus where and when. */
export function buildContext(target: AskTarget, where: { page: string; range: AskRange | null }): AskContext | null {
  return sanitizeContext({ ...target, page: where.page, range: where.range });
}

/** The card's label, with the platform for a campaign: "Wiosna (Meta)". */
export function targetLabel(ctx: Pick<AskContext, "label" | "provider">): string {
  const provider = ctx.provider ? PROVIDER_LABEL[ctx.provider as keyof typeof PROVIDER_LABEL] : null;
  return provider && ctx.label ? `${ctx.label} (${provider})` : ctx.label;
}

const CARD_NOUN: Record<CardKind, string | null> = {
  kpi: null,
  chart: "Wykres",
  campaign: "Kampania",
  alert: "Alert",
  page: null,
};

/**
 * The pieces people read: ["Reklamy", "Kampania: Wiosna (Meta)", "Ostatnie
 * 7 dni"]. Shown as chips in the sheet and joined with " · " in the e-mail,
 * the agency's list and the client's own list.
 */
export function contextParts(ctx: AskContext, presets: Readonly<Record<string, string>>): string[] {
  const parts = [pageLabel(ctx.page)];
  if (ctx.label) {
    const noun = CARD_NOUN[ctx.card];
    const label = targetLabel(ctx);
    // A chart's label already says what it is ("Wizyty dzień po dniu").
    parts.push(noun && ctx.card !== "chart" ? `${noun}: ${label}` : label);
  }
  const when = rangeText(ctx.range, presets);
  if (when) parts.push(when);
  return parts;
}

export function contextLine(ctx: AskContext, presets: Readonly<Record<string, string>>): string {
  return contextParts(ctx, presets).join(" · ");
}

// -------------------------------------------------------------- deep links

/**
 * The place the question came from, as a path inside the panel:
 * "/dre/reklamy?range=7d". Built only from validated pieces.
 */
export function deepLinkPath(slug: string, ctx: AskContext): string {
  const base = `/${encodeURIComponent(slug)}${ctx.page ? `/${ctx.page}` : ""}`;
  const q = new URLSearchParams();
  if (ctx.range?.from && ctx.range.to) {
    q.set("from", ctx.range.from);
    q.set("to", ctx.range.to);
  } else if (ctx.range?.key) {
    q.set("range", ctx.range.key);
  }
  const query = q.toString();
  return query ? `${base}?${query}` : base;
}

/** The app's origin (NEXT_PUBLIC_APP_URL) if it is a plain http(s) URL. */
export function appOrigin(appUrl: string | null | undefined): string | null {
  if (!appUrl) return null;
  try {
    const url = new URL(appUrl.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** Absolute deep link for the e-mail; null without a usable app URL. */
export function deepLink(appUrl: string | null | undefined, slug: string, ctx: AskContext): string | null {
  const origin = appOrigin(appUrl);
  return origin ? `${origin}${deepLinkPath(slug, ctx)}` : null;
}

// -------------------------------------------------------------- validation

export function validateQuestion(raw: unknown): Result<string> {
  if (typeof raw !== "string") return { ok: false, error: "Wpisz pytanie." };
  // Keep the client's line breaks, drop other control characters and runs
  // of blank lines.
  const value = raw
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (value.replace(/\s/g, "").length < QUESTION_MIN) return { ok: false, error: "Wpisz pytanie - choćby jedno zdanie." };
  if (value.length > QUESTION_MAX) {
    return { ok: false, error: `Pytanie może mieć najwyżej ${QUESTION_MAX} znaków - skróć je trochę.` };
  }
  return { ok: true, value };
}

/** The agency's optional note: trimmed, empty -> null. */
export function validateNote(raw: unknown): Result<string | null> {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "Nieprawidłowa notatka." };
  const value = raw.replace(/\r\n?/g, "\n").trim();
  if (!value) return { ok: true, value: null };
  if (value.length > NOTE_MAX) return { ok: false, error: `Notatka może mieć najwyżej ${NOTE_MAX} znaków.` };
  return { ok: true, value };
}

export function isQuestionStatus(v: unknown): v is QuestionStatus {
  return typeof v === "string" && (QUESTION_STATUSES as readonly string[]).includes(v);
}

/** The row patch for the agency's "Odpisaliśmy" toggle. */
export function answerPatch(
  answered: boolean,
  note: string | null,
  now: Date
): { status: QuestionStatus; answered_at: string | null; agency_note: string | null } {
  return answered
    ? { status: "answered", answered_at: now.toISOString(), agency_note: note }
    : { status: "open", answered_at: null, agency_note: note };
}

// -------------------------------------------------------------- rate limit

const WARSAW = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function warsawParts(t: number): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const p: Record<string, number> = {};
  for (const part of WARSAW.formatToParts(new Date(t))) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  return { y: p.year, m: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

/** Warsaw's offset from UTC at instant `t`, in ms (+1h in winter, +2h in summer). */
function warsawOffset(t: number): number {
  const p = warsawParts(t);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

/**
 * Midnight of today in Warsaw, as a UTC instant: the limit counts questions
 * per Polish calendar day, the way the client thinks of "today". Clocks
 * change at 2-3 am, never at midnight, so one offset lookup is exact.
 */
export function warsawDayStart(now: Date): Date {
  const p = warsawParts(now.getTime());
  const midnight = Date.UTC(p.y, p.m - 1, p.d);
  return new Date(midnight - warsawOffset(midnight - warsawOffset(midnight)));
}

export function rateLimit(sentToday: number, limit = DAILY_LIMIT): { ok: boolean; remaining: number } {
  const remaining = Math.max(0, limit - Math.max(0, sentToday));
  return { ok: remaining > 0, remaining };
}

export const LIMIT_REACHED = `Dziś wysłano już ${DAILY_LIMIT} pytań - to dzienny limit. Napisz jutro albo zadzwoń do swojego opiekuna.`;

const normalizeText = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The same person sending the same words again within a couple of minutes
 * (a double tap, a retry after a lost answer): the first row stands.
 */
export function findDuplicate<T extends { asked_by: string | null; question: string; created_at: string }>(
  recent: readonly T[],
  askedBy: string,
  question: string,
  now: Date
): T | null {
  const text = normalizeText(question);
  return (
    recent.find(
      (r) =>
        r.asked_by === askedBy &&
        normalizeText(r.question) === text &&
        now.getTime() - Date.parse(r.created_at) < DUPLICATE_WINDOW_MS
    ) ?? null
  );
}

// ------------------------------------------------------------------- copy

const PLACEHOLDER: Record<CardKind, string> = {
  kpi: "np. Czemu w środę spadło?",
  chart: "np. Czemu w środę spadło?",
  campaign: "np. Czy ta kampania idzie zgodnie z planem?",
  alert: "np. Czy musimy coś z tym zrobić?",
  page: "np. Czemu w środę spadło?",
};

export function placeholderFor(card: CardKind): string {
  return PLACEHOLDER[card];
}

export function plQuestions(n: number): string {
  const last = n % 10;
  const lastTwo = n % 100;
  if (n === 1) return "1 pytanie";
  return `${n} ${last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? "pytania" : "pytań"}`;
}

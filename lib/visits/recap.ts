// "Co nowego od Twojej ostatniej wizyty": the one-line recap at the top of
// Przegląd for someone coming back after two or more days. This module holds
// the pure parts - the per-user, per-client visit log kept in Supabase auth
// user_metadata, when a recap is due, and what it says. Import-free: the unit
// tests run it under Node's type stripping. Money is minor units (grosze),
// dates are Warsaw "yyyy-MM-dd" calendar days, timestamps epoch ms unless a
// name says minutes.
//
// Size matters more than readability here: user_metadata rides inside the
// access token and the session cookie on every request, so the log stores
// epoch minutes, an 8-character client key, short alert hashes, and a capped
// number of clients.

/** The user_metadata key holding the log. */
export const VISITS_META_KEY = "kaleido_visits";

/** Calendar days (Warsaw) since the last visit before a recap shows. */
export const RECAP_MIN_GAP_DAYS = 2;
/**
 * Past this the recap would sum months of data into one line; the overview
 * itself is the better welcome back. The visit is still recorded.
 */
export const RECAP_MAX_GAP_DAYS = 92;
/**
 * A recap stays up (reloads, moving between tabs) until "OK" or until this
 * long after it first showed - one sitting, not the next day's visit.
 */
export const RECAP_STICKY_MS = 12 * 3_600_000;
/** A plain revisit rewrites the timestamp at most this often. */
export const VISIT_REFRESH_MS = 3_600_000;
/** Agency users open many panels; the least recently seen drop out. */
export const MAX_TRACKED_CLIENTS = 8;
/**
 * Alerts kept in a snapshot (the most important first). With the client cap
 * this bounds the log at about 2 KB even for an agency user with many busy
 * panels; a typical client user stores under 100 bytes.
 */
export const MAX_ALERT_KEYS = 10;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const NBSP = "\u00a0";

/**
 * One client's entry. Minutes since the epoch keep it short.
 * - s: last visit;
 * - a: alerts needing a look at that visit (alertSnapshot); absent = unknown;
 * - p, t, b: a recap being shown - the visit it recaps from, when it first
 *   showed, and the alert snapshot of that earlier visit.
 */
export interface VisitEntry {
  s: number;
  a?: string;
  p?: number;
  t?: number;
  b?: string;
}

/** Entries keyed by clientVisitKey. */
export type VisitLog = Record<string, VisitEntry>;

// ------------------------------------------------------------ the log

/** First 8 hex digits of the client's uuid: unique enough among a user's panels. */
export function clientVisitKey(clientId: string): string {
  return clientId.replace(/-/g, "").slice(0, 8).toLowerCase();
}

const KEY_RE = /^[0-9a-f]{8}$/;
const SNAPSHOT_RE = /^[0-9a-z.]{0,200}$/;
const isMinutes = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v < 1e9;

/**
 * The log from a user's metadata. The user can edit their own metadata, so
 * anything malformed is dropped instead of trusted.
 */
export function parseVisitLog(meta: unknown): VisitLog {
  const raw = (meta as Record<string, unknown> | null | undefined)?.[VISITS_META_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: VisitLog = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEY_RE.test(key) || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    if (!isMinutes(v.s)) continue;
    const entry: VisitEntry = { s: v.s };
    if (typeof v.a === "string" && SNAPSHOT_RE.test(v.a)) entry.a = v.a;
    if (isMinutes(v.p) && isMinutes(v.t)) {
      entry.p = v.p;
      entry.t = v.t;
      if (typeof v.b === "string" && SNAPSHOT_RE.test(v.b)) entry.b = v.b;
    }
    out[key] = entry;
  }
  return out;
}

/** The log with one client's entry replaced; the least recently seen drop past the cap. */
export function withVisitEntry(log: VisitLog, key: string, entry: VisitEntry): VisitLog {
  const next: VisitLog = { ...log, [key]: entry };
  const keys = Object.keys(next);
  if (keys.length <= MAX_TRACKED_CLIENTS) return next;
  const keep = new Set(
    keys
      .sort((x, y) => (x === key ? -1 : y === key ? 1 : next[y].s - next[x].s))
      .slice(0, MAX_TRACKED_CLIENTS)
  );
  return Object.fromEntries(Object.entries(next).filter(([k]) => keep.has(k)));
}

// ------------------------------------------------------------ alerts

/** FNV-1a: a short, stable hash; base36 keeps it at most 7 characters. */
function hash36(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * An alert's identity across visits. A streak's id carries its first day,
 * which moves along with the scanned week for a long streak; without the
 * date it stays the same alert instead of reading as one closed and one new.
 */
export function alertKey(id: string): string {
  return hash36(id.replace(/-\d{4}-\d{2}-\d{2}$/, ""));
}

/** The alerts needing a look right now, as stored: most important first, capped, then sorted. */
export function alertSnapshot(ids: readonly string[]): string {
  const keys: string[] = [];
  for (const id of ids) {
    const k = alertKey(id);
    if (!keys.includes(k)) keys.push(k);
    if (keys.length >= MAX_ALERT_KEYS) break;
  }
  return keys.sort().join(".");
}

export interface AlertLike {
  id: string;
  title: string;
}

/** What opened and what closed between a stored snapshot and the alerts now. */
export function alertChanges(
  snapshot: string,
  current: readonly AlertLike[]
): { opened: AlertLike[]; closed: number } {
  const before = new Set(snapshot ? snapshot.split(".") : []);
  const now = new Set<string>();
  const opened: AlertLike[] = [];
  for (const a of current) {
    const k = alertKey(a.id);
    if (now.has(k)) continue;
    now.add(k);
    if (!before.has(k)) opened.push(a);
  }
  let closed = 0;
  for (const k of before) if (!now.has(k)) closed += 1;
  return { opened, closed };
}

// ------------------------------------------------------------ dates

const WARSAW_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Warsaw calendar day of an instant, "yyyy-MM-dd". */
export function warsawDate(ms: number): string {
  return WARSAW_DAY.format(new Date(ms));
}

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);

/** Whole Warsaw calendar days from one instant to another (Monday evening -> Wednesday morning = 2). */
export function calendarGapDays(fromMs: number, toMs: number): number {
  return dayNumber(warsawDate(toMs)) - dayNumber(warsawDate(fromMs));
}

const toMinutes = (ms: number) => Math.floor(ms / MINUTE_MS);
const fromMinutes = (min: number) => min * MINUTE_MS;

function recapDue(entry: VisitEntry, nowMs: number): boolean {
  const gap = calendarGapDays(fromMinutes(entry.s), nowMs);
  return gap >= RECAP_MIN_GAP_DAYS && gap <= RECAP_MAX_GAP_DAYS;
}

function recapSticky(entry: VisitEntry, nowMs: number): boolean {
  return entry.p !== undefined && entry.t !== undefined && nowMs - fromMinutes(entry.t) < RECAP_STICKY_MS;
}

// ------------------------------------------------------------ transitions

/**
 * The recap to show on this render, if any: from the last visit when this
 * is the first load after a 2+ day gap, or the recap already showing in
 * this sitting. `snapshot` is the alerts at that earlier visit (null =
 * unknown, so the recap says nothing about alerts).
 */
export function recapWindow(
  entry: VisitEntry | null | undefined,
  nowMs: number
): { fromMs: number; snapshot: string | null } | null {
  if (!entry) return null;
  if (recapDue(entry, nowMs)) return { fromMs: fromMinutes(entry.s), snapshot: entry.a ?? null };
  if (recapSticky(entry, nowMs)) return { fromMs: fromMinutes(entry.p!), snapshot: entry.b ?? null };
  return null;
}

/**
 * The entry after a visit now, or null when nothing worth a write changed
 * (a revisit within the hour with the same alerts). `snapshot` is the
 * alerts now; null (the scan failed) keeps the stored one.
 */
export function visitedEntry(
  entry: VisitEntry | null | undefined,
  nowMs: number,
  snapshot: string | null
): VisitEntry | null {
  const now = toMinutes(nowMs);
  const alerts = snapshot ?? entry?.a;
  const base: VisitEntry = alerts === undefined ? { s: now } : { s: now, a: alerts };
  if (!entry) return base;
  if (recapDue(entry, nowMs)) {
    // The recap starts showing: remember what it recaps until "OK".
    const pending: VisitEntry = { ...base, p: entry.s, t: now };
    if (entry.a !== undefined) pending.b = entry.a;
    return pending;
  }
  const sticky = recapSticky(entry, nowMs);
  const next: VisitEntry = sticky ? { ...base, p: entry.p, t: entry.t } : base;
  if (sticky && entry.b !== undefined) next.b = entry.b;
  const changed =
    (entry.p !== undefined && !sticky) ||
    nowMs - fromMinutes(entry.s) >= VISIT_REFRESH_MS ||
    (snapshot !== null && snapshot !== entry.a);
  return changed ? next : null;
}

/** The entry after "OK": seen now, nothing left to recap. */
export function dismissedEntry(
  entry: VisitEntry | null | undefined,
  nowMs: number,
  snapshot: string | null
): VisitEntry {
  const alerts = snapshot ?? entry?.a;
  return alerts === undefined ? { s: toMinutes(nowMs) } : { s: toMinutes(nowMs), a: alerts };
}

// ------------------------------------------------------------ the recap

/** One day's totals. Shops' orders and revenue come from GA4 (as the tiles below). */
export interface RecapDay {
  date: string;
  spend: number;
  clicks: number;
  sessions: number;
  orders: number;
  revenue: number;
}

export type RecapTotals = Omit<RecapDay, "date">;

/** Totals over [from, to], both inclusive. */
export function sumDays(days: readonly RecapDay[], from: string, to: string): RecapTotals {
  const t: RecapTotals = { spend: 0, clicks: 0, sessions: 0, orders: 0, revenue: 0 };
  for (const d of days) {
    if (d.date < from || d.date > to) continue;
    t.spend += d.spend;
    t.clicks += d.clicks;
    t.sessions += d.sessions;
    t.orders += d.orders;
    t.revenue += d.revenue;
  }
  return t;
}

export interface RecordLike {
  title: string;
  /** Warsaw day the record was reached, if known. */
  achievedOn: string | null;
}

/** Records reached on or after the last visit's day. */
export function recordsSince<T extends RecordLike>(records: readonly T[], from: string, to: string): T[] {
  return records.filter((r) => r.achievedOn !== null && r.achievedOn >= from && r.achievedOn <= to);
}

/** Polish plural: 1 kliknięcie, 2 kliknięcia, 5 kliknięć. */
export function plural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.round(n));
  if (abs === 1) return one;
  const last = abs % 10;
  const lastTwo = abs % 100;
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
}

/** "12 400" with non-breaking spaces (as formatNumberPL), so a figure never wraps. */
export function groupNumber(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}${String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)}`;
}

/** Whole złote: "3 450 zł". */
export function zl(grosze: number): string {
  return `${groupNumber(grosze / 100)}${NBSP}zł`;
}

const WEEKDAY_AT = ["w niedzielę", "w poniedziałek", "we wtorek", "w środę", "w czwartek", "w piątek", "w sobotę"];
const MONTHS_GEN = [
  "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca",
  "lipca", "sierpnia", "września", "października", "listopada", "grudnia",
];

/**
 * When the last visit was, to follow "Od Twojej ostatniej wizyty":
 * "przedwczoraj", "w czwartek" within the week, else "24 grudnia" (+ the
 * year when it isn't this one).
 */
export function visitWhen(from: string, today: string): string {
  const gap = dayNumber(today) - dayNumber(from);
  if (gap === 2) return "przedwczoraj";
  const d = new Date(`${from}T00:00:00Z`);
  if (gap > 2 && gap < 7) return WEEKDAY_AT[d.getUTCDay()];
  const base = `${d.getUTCDate()}${NBSP}${MONTHS_GEN[d.getUTCMonth()]}`;
  return from.slice(0, 4) === today.slice(0, 4) ? base : `${base} ${from.slice(0, 4)}`;
}

export interface RecapFact {
  /** The figure, bold: "1 240", "3 450 zł". */
  value: string;
  /** What it counts: "kliknięć", "na reklamy". */
  label: string;
}

export interface RecapAlertNote {
  text: string;
  /** bad: new alerts; good: closed ones, or none new. */
  tone: "bad" | "good";
  /**
   * New alerts only: every alert needing a look now, when the new ones are
   * not all of them - the strip says "5 nowych alertów (z 7 do
   * sprawdzenia)", so the status pill's "7 rzeczy do sprawdzenia" reads as
   * the same count, not a contradicting one.
   */
  of?: number;
}

export interface Recap {
  /** Warsaw day of the last visit (the window's first day). */
  from: string;
  /** Today (the window's last day). */
  to: string;
  /** "przedwczoraj" | "w czwartek" | "24 grudnia". */
  when: string;
  facts: RecapFact[];
  /** The newest record's headline and how many more there are. */
  record: { title: string; more: number } | null;
  alerts: RecapAlertNote[];
  /** Where "Zobacz szczegóły" goes: Alerty when something new opened, else Przegląd over the window. */
  target: "alerts" | "range";
}

export interface RecapInput {
  fromMs: number;
  nowMs: number;
  /** Shops speak in orders and sales; everyone else never sees revenue. */
  ecommerce: boolean;
  days: readonly RecapDay[];
  /** Records as the overview lists them (null = not read in time). */
  records: readonly RecordLike[] | null;
  /** Alerts at the last visit (null = unknown). */
  snapshot: string | null;
  /** Alerts needing a look now, most important first (null = unknown). */
  alerts: readonly AlertLike[] | null;
}

/**
 * The recap, or null when there is nothing to tell (no data synced, no
 * record, no alert moved).
 */
export function buildRecap(input: RecapInput): Recap | null {
  const from = warsawDate(input.fromMs);
  const to = warsawDate(input.nowMs);
  const t = sumDays(input.days, from, to);

  const facts: RecapFact[] = [];
  // Engagement clients never get revenue words, even if GA4 happens to log a purchase.
  if (input.ecommerce && (t.orders > 0 || t.revenue > 0)) {
    facts.push({ value: groupNumber(t.orders), label: plural(t.orders, "zamówienie", "zamówienia", "zamówień") });
    facts.push({ value: zl(t.revenue), label: "sprzedaży" });
  } else {
    if (t.spend > 0) facts.push({ value: zl(t.spend), label: "na reklamy" });
    if (t.clicks > 0) facts.push({ value: groupNumber(t.clicks), label: plural(t.clicks, "kliknięcie", "kliknięcia", "kliknięć") });
    if (t.sessions > 0) {
      facts.push({ value: groupNumber(t.sessions), label: plural(t.sessions, "wizyta", "wizyty", "wizyt") });
    }
  }

  const fresh = input.records ? recordsSince(input.records, from, to) : [];
  const record = fresh.length > 0 ? { title: fresh[0].title, more: fresh.length - 1 } : null;

  const alerts: RecapAlertNote[] = [];
  let opened = 0;
  let closed = 0;
  if (input.snapshot !== null && input.alerts !== null) {
    const change = alertChanges(input.snapshot, input.alerts);
    opened = change.opened.length;
    closed = change.closed;
    if (opened > 0) {
      const text = `${opened} ${plural(opened, "nowy alert", "nowe alerty", "nowych alertów")}`;
      // The total as the bell and the pill count it: every entry, not keys.
      const total = input.alerts.length;
      alerts.push(total > opened ? { text, tone: "bad", of: total } : { text, tone: "bad" });
    }
    if (closed > 0) {
      const n = closed;
      alerts.push({
        text:
          opened > 0
            ? `${n} ${plural(n, "zamknięty", "zamknięte", "zamkniętych")}`
            : `${n} ${plural(n, "alert zamknięty", "alerty zamknięte", "alertów zamkniętych")}`,
        tone: "good",
      });
    }
    if (alerts.length === 0) alerts.push({ text: "bez nowych alertów", tone: "good" });
  }

  if (facts.length === 0 && !record && opened === 0 && closed === 0) return null;
  return {
    from,
    to,
    when: visitWhen(from, to),
    facts,
    record,
    alerts,
    target: opened > 0 ? "alerts" : "range",
  };
}

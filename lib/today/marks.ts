// "Zrobione / Pomiń" on the actions of "Co dziś robimy" (the Dziś view), and
// the weekly recap "Co zrobiliśmy w tym tygodniu". This module holds the
// pure parts: the stable key of each action, the stored mark, which actions
// a mark hides, and the recap's week in Europe/Warsaw. Import-free (type
// imports aside): the unit tests run it under Node's type stripping.
//
// Stable keys. A mark hides an action for as long as the action keeps its
// key, so the key names the issue, never the day's numbers:
// - goal at risk: the goal row plus its definition (metric, target, dates).
//   The pace and "realized %" move every day and don't count; an edited
//   target or deadline is a new plan, so it asks again.
// - creative test proposal: the proposal kind plus the ad. The estimate
//   moves daily; the same ad switching from "dołożyć" to "wyłączyć" is a
//   different decision, so it asks again.
// - season budget: the day. "Dziś według planu" is a new figure every day.
// - calendar reminder: the occasion, its year and the milestone (T-42 ...
//   T-2, lib/calendar/reminders). "Zrobione" hides that milestone, the next
//   one asks again; "Pomiń" hides the rest of that occasion's reminders for
//   the year too - an occasion the client doesn't do is one click, not five.
// Marks older than MARK_KEEP_DAYS are dropped, so a proposal still standing
// three months after a "Pomiń" asks once more.

import type { ActionSource } from "./brief";

export type MarkStatus = "done" | "skipped";

/** Who marked it, as the recap names them (never base access on it). */
export type AuthorKind = "agency" | "client" | "link";

export interface MarkAuthor {
  /** auth user id */
  id: string;
  kind: AuthorKind;
  /** A first name or handle to show; null for password-link accounts and unknowns. */
  name: string | null;
}

/** One stored mark (a report_cache row per action, lib/today/marks-store). */
export interface ActionMark {
  key: string;
  status: MarkStatus;
  /** ISO timestamp (UTC) of the click. */
  at: string;
  by: MarkAuthor;
  /** The action's words when it was marked: the recap shows them after the action is gone. */
  title: string;
  tag: string;
  source: ActionSource;
}

export const MARK_KEY_MAX = 200;
export const MARK_TITLE_MAX = 240;
export const MARK_TAG_MAX = 60;
const NAME_MAX = 40;
/** Marks are forgotten after this; the recap needs one week, the hiding a few. */
export const MARK_KEEP_DAYS = 90;

const DAY_MS = 86_400_000;

// ------------------------------------------------------------ stable keys

const SOURCES: readonly ActionSource[] = ["goal", "test", "calendar", "budget"];

/**
 * One key part: URI-encoded, plus the few characters encodeURIComponent
 * leaves alone, so a part never contains the ":" separator and the whole
 * key matches MARK_KEY.
 */
function part(value: string | number): string {
  return encodeURIComponent(String(value)).replace(
    /[!'()*~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

const MARK_KEY = new RegExp(`^(${SOURCES.join("|")}):[A-Za-z0-9_.%:-]{1,${MARK_KEY_MAX}}$`);

export function goalMarkKey(g: {
  id: string;
  metric: string;
  target: number;
  startDate: string;
  endDate: string;
}): string {
  return `goal:${part(g.id)}:${part(g.metric)}:${part(g.target)}:${part(g.startDate)}:${part(g.endDate)}`;
}

export function testMarkKey(a: { kind: string; adId: string }): string {
  return `test:${part(a.kind)}:${part(a.adId)}`;
}

/** The season budget's row: one per Warsaw day. */
export function budgetMarkKey(day: string): string {
  return `budget:${part(day)}`;
}

/** A calendar reminder: one per occasion, year and milestone (lib/calendar/reminders). */
export function calendarMarkKey(r: { occasionId: string; year: number; milestone: number }): string {
  return `calendar:${part(r.occasionId)}:${part(r.year)}:${part(r.milestone)}`;
}

/** "calendar:<occasion>:<year>" - the occasion a calendar key belongs to; null for any other key. */
function calendarOccasionOf(key: string): string | null {
  if (!key.startsWith("calendar:")) return null;
  const cut = key.lastIndexOf(":");
  return cut > "calendar:".length ? key.slice(0, cut) : null;
}

/** Whether a key has the shape the builders above produce (server action input check). */
export function isMarkKey(key: unknown): key is string {
  return typeof key === "string" && key.length <= MARK_KEY_MAX && MARK_KEY.test(key);
}

export function markSourceOf(key: string): ActionSource | null {
  if (!isMarkKey(key)) return null;
  const source = key.slice(0, key.indexOf(":")) as ActionSource;
  return SOURCES.includes(source) ? source : null;
}

// ------------------------------------------------------------ stored marks

const clip = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** A mark as it is written: words trimmed and capped, the source read off the key. */
export function newMark(input: {
  key: string;
  status: MarkStatus;
  at: string;
  by: MarkAuthor;
  title: string;
  tag: string;
}): ActionMark | null {
  const source = markSourceOf(input.key);
  const title = clip(input.title, MARK_TITLE_MAX);
  if (!source || !title) return null;
  return {
    key: input.key,
    status: input.status,
    at: input.at,
    by: {
      id: input.by.id,
      kind: input.by.kind,
      name: input.by.name ? clip(input.by.name, NAME_MAX) || null : null,
    },
    title,
    tag: clip(input.tag, MARK_TAG_MAX),
    source,
  };
}

const AUTHOR_KINDS: readonly AuthorKind[] = ["agency", "client", "link"];

/** A stored payload back into a mark; null for anything malformed. */
export function parseMark(raw: unknown): ActionMark | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const by = (r.by && typeof r.by === "object" ? r.by : null) as Record<string, unknown> | null;
  if (
    !isMarkKey(r.key) ||
    (r.status !== "done" && r.status !== "skipped") ||
    typeof r.at !== "string" ||
    !Number.isFinite(Date.parse(r.at)) ||
    typeof r.title !== "string" ||
    !by ||
    typeof by.id !== "string"
  ) {
    return null;
  }
  const kind = AUTHOR_KINDS.includes(by.kind as AuthorKind) ? (by.kind as AuthorKind) : "client";
  return newMark({
    key: r.key,
    status: r.status,
    at: r.at,
    by: { id: by.id, kind, name: typeof by.name === "string" ? by.name : null },
    title: r.title,
    tag: typeof r.tag === "string" ? r.tag : "",
  });
}

/** Whether a mark is too old to count (MARK_KEEP_DAYS). */
export function markExpired(mark: Pick<ActionMark, "at">, nowMs: number): boolean {
  return nowMs - Date.parse(mark.at) > MARK_KEEP_DAYS * DAY_MS;
}

// ------------------------------------------------------------ hiding

/**
 * Keys of the actions a mark hides: done and skipped alike - plus, among
 * `candidates`, every calendar reminder of an occasion (that year) whose
 * reminder was skipped once.
 */
export function hiddenKeys(marks: readonly ActionMark[], candidates: readonly { key: string }[] = []): Set<string> {
  const out = new Set(marks.map((m) => m.key));
  const skipped = new Set<string>();
  for (const m of marks) {
    const occasion = m.status === "skipped" ? calendarOccasionOf(m.key) : null;
    if (occasion) skipped.add(occasion);
  }
  if (skipped.size > 0) {
    for (const c of candidates) {
      const occasion = calendarOccasionOf(c.key);
      if (occasion && skipped.has(occasion)) out.add(c.key);
    }
  }
  return out;
}

/**
 * Each list without the marked actions. Runs before the picking
 * (lib/today/brief pickActions), so a marked action frees its slot for
 * the next one instead of leaving a gap.
 */
export function withoutMarked<T extends { key: string }>(
  lists: Partial<Record<ActionSource, readonly T[]>>,
  hidden: ReadonlySet<string>
): Partial<Record<ActionSource, T[]>> {
  const out: Partial<Record<ActionSource, T[]>> = {};
  for (const source of SOURCES) {
    const list = lists[source];
    if (list) out[source] = list.filter((it) => !hidden.has(it.key));
  }
  return out;
}

/** How many of today's candidates a mark hides ("Na dziś wszystko zrobione" vs "nic nie wymaga"). */
export function countMarked<T extends { key: string }>(
  lists: Partial<Record<ActionSource, readonly T[]>>,
  hidden: ReadonlySet<string>
): number {
  let n = 0;
  for (const source of SOURCES) for (const it of lists[source] ?? []) if (hidden.has(it.key)) n += 1;
  return n;
}

// ------------------------------------------------------------ who

/** A display name from the auth user: the profile's name, else the address's first word. */
export function displayNameOf(
  email: string | null | undefined,
  metadata: Record<string, unknown> | null | undefined
): string | null {
  for (const field of ["full_name", "name"]) {
    const v = metadata?.[field];
    if (typeof v === "string" && v.trim()) return clip(v, NAME_MAX);
  }
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  if (!local) return null;
  const first = local.split(/[._+-]/)[0] ?? "";
  const word = first.length >= 2 ? first : local;
  return clip(word.charAt(0).toUpperCase() + word.slice(1), NAME_MAX);
}

/** Who to name in the recap: "Ty" for the viewer, else the name, else the side. */
export function authorLabel(by: MarkAuthor, viewerId: string | null): string {
  if (viewerId && by.id === viewerId) return "Ty";
  if (by.kind !== "link" && by.name) return by.name;
  return by.kind === "agency" ? "agencja" : "klient";
}

// ------------------------------------------------------------ weeks (Warsaw)

const WARSAW_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Warsaw calendar day of an instant, "yyyy-MM-dd". */
export function warsawDay(ms: number): string {
  return WARSAW_DAY.format(new Date(ms));
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The Monday of a calendar day's week (Polish weeks start on Monday). */
export function mondayOf(day: string): string {
  return addDays(day, -((weekdayOf(day) + 6) % 7));
}

export interface RecapWindow {
  start: string;
  end: string;
  /**
   * Monday: the week has only just begun, so the recap looks back at the
   * whole previous week (and opens by itself) - the weekly moment. Other
   * days: this week so far, folded.
   */
  lastWeek: boolean;
}

export function recapWindow(today: string): RecapWindow {
  if (weekdayOf(today) === 1) return { start: addDays(today, -7), end: addDays(today, -1), lastWeek: true };
  return { start: mondayOf(today), end: today, lastWeek: false };
}

const WEEKDAY_SHORT = ["niedz.", "pon.", "wt.", "śr.", "czw.", "pt.", "sob."];

const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`;

/** "dziś", "wczoraj", else "pon. 28.12". */
export function whenLabel(day: string, today: string): string {
  if (day === today) return "dziś";
  if (day === addDays(today, -1)) return "wczoraj";
  return `${WEEKDAY_SHORT[weekdayOf(day)]} ${dm(day)}`;
}

/** "21–27.12", or "28.12–3.01" across a month. */
export function rangeLabel(start: string, end: string): string {
  if (start === end) return dm(start);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${Number(start.slice(8, 10))}–${dm(end)}`;
  return `${dm(start)}–${dm(end)}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}

export interface RecapRow {
  key: string;
  title: string;
  tag: string;
  /** "dziś", "wczoraj", "pon. 28.12" (Warsaw day of the click). */
  when: string;
  who: string;
}

export interface WeekRecap {
  title: string;
  /** The week's days, e.g. "28–31.12". */
  range: string;
  /** Open by itself (Monday's look back). */
  open: boolean;
  /** Newest first, at most RECAP_MAX_ROWS. */
  rows: RecapRow[];
  total: number;
  /** total - rows.length */
  more: number;
}

export const RECAP_MAX_ROWS = 8;

/**
 * "Co zrobiliśmy w tym tygodniu": the actions marked done in the recap's
 * window (Warsaw days of the clicks), newest first. Skipped ones are not a
 * thing we did. null when there is nothing to list.
 */
export function weekRecap(
  marks: readonly ActionMark[],
  today: string,
  viewerId: string | null,
  max = RECAP_MAX_ROWS
): WeekRecap | null {
  const w = recapWindow(today);
  const done = marks
    .map((m) => ({ m, ms: Date.parse(m.at) }))
    .filter(({ m, ms }) => {
      if (m.status !== "done" || !Number.isFinite(ms)) return false;
      const day = warsawDay(ms);
      return day >= w.start && day <= w.end;
    })
    .sort((a, b) => b.ms - a.ms);
  if (done.length === 0) return null;
  const rows = done.slice(0, max).map(({ m, ms }) => ({
    key: m.key,
    title: m.title,
    tag: m.tag,
    when: whenLabel(warsawDay(ms), today),
    who: authorLabel(m.by, viewerId),
  }));
  return {
    title: w.lastWeek ? "Co zrobiliśmy w poprzednim tygodniu" : "Co zrobiliśmy w tym tygodniu",
    range: rangeLabel(w.start, w.end),
    open: w.lastWeek,
    rows,
    total: done.length,
    more: done.length - rows.length,
  };
}

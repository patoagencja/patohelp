// A client's own events in the marketing calendar (premieres, sales, trade
// fairs, open days, product launches), added by the agency. Pure and
// import-free apart from types: the form (browser), the Server Actions, the
// page and the unit tests (Node's type stripping) share it, so a limit or a
// message is defined exactly once. The SQL side
// (supabase/migrations/0051_calendar_custom_events.sql) repeats the limits.
//
// The adapter turns each event into an ordinary EventDef, so the calendar's
// own functions (occurrence, upcoming, countdown) give it the same phases
// and countdown as the built-in occasions without knowing it exists.

import type { EventDef, EventSize } from "./events";

export const CUSTOM_EVENTS_MIGRATION = "0051_calendar_custom_events.sql";
export const CUSTOM_EVENTS_TABLE = "calendar_custom_events";

/** Occurrence ids of custom events: never clash with the built-in slugs. */
export const CUSTOM_ID_PREFIX = "wlasne-";

export const NAME_MAX = 120;
export const NOTE_MAX = 500;
export const URL_MAX = 500;
/** end - start, in days: a season at most (the built-in ones run up to ~4 months). */
export const MAX_SPAN_DAYS = 365;
/** The Kalendarz looks a year ahead; an event further out would vanish on save. */
export const HORIZON_DAYS = 365;

export type CustomEvent = {
  id: string;
  name: string;
  /** ISO calendar dates (Europe/Warsaw), inclusive. */
  start: string;
  end: string;
  size: EventSize;
  note: string | null;
  url: string | null;
};

export type CustomEventInput = Omit<CustomEvent, "id">;

/** What the form sends: raw strings, checked here. */
export type CustomEventDraft = {
  name: string;
  start: string;
  end?: string | null;
  size: string;
  note?: string | null;
  url?: string | null;
};

export type Field = "name" | "start" | "end" | "size" | "note" | "url";
export type Result<T> = { ok: true; value: T } | { ok: false; error: string; field?: Field };

/**
 * The three sizes, as the form offers them. `prepWeeks` repeats
 * LEAD_TIMES[size].prep / 7 (a test keeps them in step), so the agency sees
 * what a size means before picking it.
 */
export const SIZE_OPTIONS: ReadonlyArray<{ id: EventSize; label: string; prepWeeks: number; examples: string }> = [
  { id: "duze", label: "Duże", prepWeeks: 6, examples: "główna wyprzedaż roku, premiera flagowego produktu" },
  { id: "srednie", label: "Średnie", prepWeeks: 4, examples: "targi, premiera kolekcji, promocja sezonowa" },
  { id: "male", label: "Małe", prepWeeks: 3, examples: "dzień otwarty, webinar, krótka promocja" },
];

export function isEventSize(v: unknown): v is EventSize {
  return v === "duze" || v === "srednie" || v === "male";
}

// ---------------------------------------------------------------- dates

const MS_DAY = 86_400_000;

function utc(iso: string): number {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
}

function days(a: string, b: string): number {
  return Math.round((utc(b) - utc(a)) / MS_DAY);
}

function plusDays(iso: string, n: number): string {
  return new Date(utc(iso) + n * MS_DAY).toISOString().slice(0, 10);
}

/** A real calendar day written as yyyy-MM-dd (no 31 February, no 2027-2-1). */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const year = Number(v.slice(0, 4));
  if (year < 2000 || year > 2100) return false;
  return new Date(utc(v)).toISOString().slice(0, 10) === v;
}

// ---------------------------------------------------------------- validation

function cleanText(v: string | null | undefined): string {
  return (v ?? "").replace(/\s+/g, " ").trim();
}

/**
 * "przyklad.pl/targi" -> "https://przyklad.pl/targi". Only http(s) links
 * with a dotted host pass: the link is rendered as an anchor, so nothing
 * like javascript: may ever get through.
 */
export function normalizeUrl(raw: string | null | undefined): Result<string | null> {
  const text = (raw ?? "").trim();
  if (!text) return { ok: true, value: null };
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  const bad = { ok: false as const, error: "Podaj pełny adres strony, np. https://przyklad.pl/targi.", field: "url" as const };
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return bad;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return bad;
  if (!parsed.hostname.includes(".") || /\s/.test(text)) return bad;
  const href = parsed.href;
  if (href.length > URL_MAX) {
    return { ok: false, error: `Link może mieć najwyżej ${URL_MAX} znaków.`, field: "url" };
  }
  return { ok: true, value: href };
}

/**
 * Checks one event as the agency typed it, against today's Warsaw date.
 * An empty end date means a one-day event. The event must still be ahead
 * (or running) and start within the calendar's year ahead - otherwise it
 * would disappear from the page the moment it is saved.
 */
export function validateCustomEvent(draft: CustomEventDraft, today: string): Result<CustomEventInput> {
  const name = cleanText(draft.name);
  if (!name) return { ok: false, error: "Wpisz nazwę wydarzenia.", field: "name" };
  if (name.length > NAME_MAX) {
    return { ok: false, error: `Nazwa może mieć najwyżej ${NAME_MAX} znaków.`, field: "name" };
  }

  const start = (draft.start ?? "").trim();
  if (!start) return { ok: false, error: "Podaj datę wydarzenia.", field: "start" };
  if (!isIsoDate(start)) return { ok: false, error: "Nieprawidłowa data początku.", field: "start" };
  const endRaw = (draft.end ?? "").trim();
  const end = endRaw || start;
  if (!isIsoDate(end)) return { ok: false, error: "Nieprawidłowa data końca.", field: "end" };
  if (end < start) return { ok: false, error: "Koniec nie może być przed początkiem.", field: "end" };
  if (days(start, end) > MAX_SPAN_DAYS) {
    return { ok: false, error: "Wydarzenie może trwać najwyżej rok.", field: "end" };
  }
  if (end < today) {
    return {
      ok: false,
      error: "To wydarzenie już się skończyło - kalendarz pokazuje tylko to, co przed nami.",
      field: endRaw ? "end" : "start",
    };
  }
  if (start > plusDays(today, HORIZON_DAYS)) {
    return { ok: false, error: "Kalendarz sięga rok naprzód - wybierz datę najwyżej rok od dziś.", field: "start" };
  }

  const size = (draft.size ?? "").trim();
  if (!isEventSize(size)) return { ok: false, error: "Wybierz wielkość wydarzenia.", field: "size" };

  // The note keeps its line breaks (a short list reads better that way);
  // only the ends are trimmed.
  const note = (draft.note ?? "").trim();
  if (note.length > NOTE_MAX) {
    return { ok: false, error: `Notatka może mieć najwyżej ${NOTE_MAX} znaków.`, field: "note" };
  }

  const url = normalizeUrl(draft.url);
  if (!url.ok) return url;

  return { ok: true, value: { name, start, end, size, note: note || null, url: url.value } };
}

// ---------------------------------------------------------------- rows

/**
 * One database row, leniently: anything malformed (a hand edit in the SQL
 * editor) is dropped instead of breaking the page.
 */
export function rowToCustomEvent(row: unknown): CustomEvent | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const start = typeof r.start_date === "string" ? r.start_date.slice(0, 10) : null;
  const end = typeof r.end_date === "string" ? r.end_date.slice(0, 10) : null;
  const name = typeof r.name === "string" ? cleanText(r.name) : "";
  if (typeof r.id !== "string" || !name || !isIsoDate(start) || !isIsoDate(end) || end < start) return null;
  const url = typeof r.url === "string" ? normalizeUrl(r.url) : null;
  return {
    id: r.id,
    name,
    start,
    end,
    size: isEventSize(r.size) ? r.size : "srednie",
    note: typeof r.note === "string" && r.note.trim() ? r.note.trim() : null,
    url: url && url.ok ? url.value : null,
  };
}

// ---------------------------------------------------------------- adapter

/**
 * A custom event as a calendar EventDef: shown for every branch filter
 * (it is the client's own), one-off (only in its own year), with the
 * lead-time phases of its size counted back from its first day.
 */
export function customEventDef(ev: CustomEvent): EventDef {
  return {
    id: `${CUSTOM_ID_PREFIX}${ev.id}`,
    name: ev.name,
    size: ev.size,
    branches: ["wszystkie"],
    note: ev.note ?? "",
    day: () => ev.start,
    lastsDays: Math.max(0, days(ev.start, ev.end)),
    onlyInYear: Number(ev.start.slice(0, 4)),
  };
}

export function customEventDefs(list: readonly CustomEvent[]): EventDef[] {
  return list.map(customEventDef);
}

/** The custom events by the occurrence id the calendar gives them. */
export function customByOccurrenceId(list: readonly CustomEvent[]): Record<string, CustomEvent> {
  const out: Record<string, CustomEvent> = {};
  for (const ev of list) out[`${CUSTOM_ID_PREFIX}${ev.id}`] = ev;
  return out;
}

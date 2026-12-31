import { getISOWeek, getISOWeekYear } from "date-fns";
import type { SupabaseClient } from "@supabase/supabase-js";

import { brandEmailTone } from "@/lib/branding/palette";
import { customEventDefs } from "@/lib/calendar/custom";
import { loadCustomEvents } from "@/lib/calendar/custom-load";
import { EVENTS, upcoming } from "@/lib/calendar/events";
import { occasionPlanHref } from "@/lib/calendar/plan";
import { upcomingReminders } from "@/lib/calendar/reminders";
import { getClientBranding } from "@/lib/dashboard/branding";
import { getDashboardData } from "@/lib/dashboard/metrics";
import {
  getAgencyWorkEntries,
  type AgencyWorkCategory,
} from "@/lib/dashboard/overview";
import { getRecords, type RecordIcon, type RecordItem } from "@/lib/dashboard/records";
import { buildStory, type Story, type StoryFact, type Tone } from "@/lib/dashboard/story";
import { loadNetProfitDays, netProfitTotal } from "@/lib/daily-net/load";
import { type WeeklyNetLine, weeklyNetLine } from "@/lib/net-profit/breakdown";
import {
  KALEIDO_FOOTER,
  NO_EMAIL_BRAND,
  brandHeaderRows,
  emailBrand,
  emailLogoUrl as brandEmailLogoUrl,
  type EmailBrand,
} from "@/lib/notify/email-brand";
import { calendarMarkKey, hiddenKeys } from "@/lib/today/marks";
import { readMarks } from "@/lib/today/marks-store";
import { formatPlnWhole } from "@/lib/utils";

// "Twój tydzień w skrócie": the Monday e-mail for non-technical marketing
// managers. Deterministic on purpose (no LLM cost): the words come from the
// same buildStory()/getRecords() the dashboard uses, so the e-mail never says
// something the panel would contradict.
//
// Split in two halves:
// - loadWeeklyDigest(): reads Supabase only (never the ad/GA4 APIs);
// - buildWeeklyDigestEmail(): pure string builder, testable without a DB.

// ---- dates (plain yyyy-MM-dd strings in UTC maths, so no TZ drift) ----

const DAY_MS = 86_400_000;
const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(toDate(s).getTime() + n * DAY_MS));

export interface DigestWeek {
  start: string; // Monday
  end: string; // Sunday
  prevStart: string;
  prevEnd: string;
  /** Dedupe key for notifications_sent, e.g. "weekly-digest-2026-W40". */
  key: string;
}

/**
 * The last COMPLETE Mon-Sun week before `today` (Warsaw yyyy-MM-dd). On a
 * Monday that's the week ending yesterday; on a Sunday the running week isn't
 * finished yet, so it's the one before.
 */
export function previousFullWeek(today: string): DigestWeek {
  const dow = toDate(today).getUTCDay(); // 0 = Sunday
  const end = addDays(today, -(((dow + 6) % 7) + 1));
  const start = addDays(end, -6);
  // Noon avoids the server's local TZ shifting the date for date-fns.
  const anchor = new Date(`${start}T12:00:00`);
  const week = String(getISOWeek(anchor)).padStart(2, "0");
  return {
    start,
    end,
    prevStart: addDays(start, -7),
    prevEnd: addDays(start, -1),
    key: `weekly-digest-${getISOWeekYear(anchor)}-W${week}`,
  };
}

const MONTHS_GEN = [
  "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca",
  "lipca", "sierpnia", "września", "października", "listopada", "grudnia",
];

/** "5–11 października 2026" / "28 września – 4 października 2026". */
export function weekRangePl(start: string, end: string, withYear = true): string {
  const s = toDate(start);
  const e = toDate(end);
  const sy = s.getUTCFullYear();
  const ey = e.getUTCFullYear();
  const yearEnd = withYear ? ` ${ey}` : "";
  if (sy !== ey) {
    return `${s.getUTCDate()} ${MONTHS_GEN[s.getUTCMonth()]} ${sy} – ${e.getUTCDate()} ${MONTHS_GEN[e.getUTCMonth()]}${yearEnd}`;
  }
  if (s.getUTCMonth() === e.getUTCMonth()) {
    return `${s.getUTCDate()}–${e.getUTCDate()} ${MONTHS_GEN[e.getUTCMonth()]}${yearEnd}`;
  }
  return `${s.getUTCDate()} ${MONTHS_GEN[s.getUTCMonth()]} – ${e.getUTCDate()} ${MONTHS_GEN[e.getUTCMonth()]}${yearEnd}`;
}

/** "28.09–4.10" for the subject line, where space is tight. */
function weekRangeShort(start: string, end: string): string {
  const f = (s: string) => {
    const d = toDate(s);
    return `${d.getUTCDate()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  return `${f(start)}–${f(end)}`;
}

// ---- content ----

export interface WeeklyDigestContent {
  clientName: string;
  week: DigestWeek;
  story: Story;
  /** Records reached during (or since) the reported week only. */
  records: RecordItem[];
  /** The client's own ad spend - never agency fees or other costs. */
  spendMinorUnits: number;
  prevSpendMinorUnits: number;
  dashboardUrl: string;
  /** "Co zrobiliśmy w tym tygodniu": manual, client-visible entries (max 5). */
  agencyWork?: { date: string; title: string; category: AgencyWorkCategory }[];
  /** The client's logo and colour for the header, hero and button. */
  brand?: EmailBrand;
  /** "Najbliższe okazje": the calendar's reminders for the coming week, at most two. */
  occasions?: DigestOccasion[];
  /** Shops with net profit set up (Wynik → Zysk netto): the week's net profit against the week before. */
  netProfit?: WeeklyNetLine | null;
}

/** One occasion in the digest (lib/calendar/reminders, in the e-mail's words). */
export interface DigestOccasion {
  name: string;
  /** The occasion's first and last day (yyyy-MM-dd); the countdown runs to `start`. */
  start: string;
  end: string;
  approximate: boolean;
  /** "za 4 tygodnie", "za 30 dni". */
  until: string;
  /** "zamów kreacje i zaplanuj ofertę" */
  action: string;
  /** "Przygotowanie do 11 maja, potem rozgrzewka." */
  detail: string;
  /** The occasion's plan on the Kalendarz page. */
  href: string;
}

/** At most this many occasions: the e-mail is about last week, this is a look ahead. */
const DIGEST_OCCASIONS = 2;

/**
 * The next one or two occasions with a reminder in the coming week, the
 * client's own events included, minus the ones the client already marked
 * on Dziś ("Zrobione" on that reminder, or "Pomiń" on the occasion).
 * Branches aren't saved per client yet: a shop hears about every occasion,
 * an engagement client about the ones for everyone (and its own).
 */
async function loadDigestOccasions(
  admin: SupabaseClient,
  client: { id: string; slug: string; ecommerce: boolean },
  today: string,
  panelUrl: string
): Promise<DigestOccasion[]> {
  // Never throws; without the table, or on a failed read, the built-in ones alone.
  const custom = await loadCustomEvents(client.id, today, admin);
  const occasions = [...EVENTS, ...(custom.state === "ok" ? customEventDefs(custom.events) : [])];
  const reminders = upcomingReminders(upcoming(today, [], 60, occasions), today, {
    shop: client.ecommerce,
    branches: [],
  });
  if (reminders.length === 0) return [];
  const keyed = reminders.map((r) => ({ r, key: calendarMarkKey(r) }));
  // A failed read just shows them all: a reminder too many beats none.
  const hidden = hiddenKeys((await readMarks(admin, client.id)) ?? [], keyed);
  return keyed
    .filter(({ key }) => !hidden.has(key))
    .slice(0, DIGEST_OCCASIONS)
    .map(({ r }) => ({
      name: r.occasion.name,
      start: r.occasion.start,
      end: r.occasion.end,
      approximate: r.occasion.approximate,
      until: r.until,
      action: r.action,
      detail: r.detail,
      href: occasionPlanHref(`${panelUrl}/${client.slug}`, r.occasion),
    }));
}

// buildStory() compares against "the previous period"; in a weekly e-mail the
// reader should know exactly what that is, so name it.
const weekly = (s: string) =>
  s
    .replace(/niż w poprzednim okresie/g, "niż tydzień wcześniej")
    .replace(/niż wcześniej/g, "niż tydzień wcześniej")
    .replace(/jak wcześniej/g, "jak tydzień wcześniej");

/**
 * Everything the digest needs for one client, read from Supabase with the
 * service-role client (the cron has no user session). Returns null when the
 * week has no data at all - an empty e-mail would only look like a bug.
 */
export async function loadWeeklyDigest(
  admin: SupabaseClient,
  client: { id: string; name: string; slug: string; ecommerce: boolean },
  today: string,
  appUrl: string
): Promise<WeeklyDigestContent | null> {
  const week = previousFullWeek(today);
  const data = await getDashboardData(
    client.id,
    "7d",
    { start: week.start, end: week.end },
    admin
  );

  const { kpis } = data;
  if (
    kpis.clicks.value === 0 &&
    kpis.sessions.value === 0 &&
    kpis.spendMinorUnits.value === 0
  ) {
    return null;
  }

  // Engagement clients never get revenue/ROAS: neither the story nor the
  // records are given e-commerce data unless the client is a shop.
  const story = buildStory({
    kpis,
    trend: data.trend,
    ecommerce: client.ecommerce ? data.ecommerce : null,
  });

  const panelUrl = appUrl.replace(/\/+$/, "");
  // The rest is independent: side by side, not one read after another (the
  // cron has one client after another to get through in its time).
  const [recordsAll, workAll, netProfit, branding, occasions] = await Promise.all([
    // getRecords() runs with the real "today" so a just-finished week is
    // described as finished ("Tydzień 28 września – 4 października
    // przyniósł"), not as running. A failure fails the digest, as before.
    getRecords(client.id, { ecommerce: client.ecommerce, today }),
    // A failed read just drops the section - the digest matters more.
    getAgencyWorkEntries(client.id, week.start, week.end, admin).catch(() => []),
    // Shops only, and only once the margins are set; a failed read just
    // leaves the line out - the digest matters more.
    client.ecommerce ? weeklyNetProfit(client.id, week).catch(() => null) : Promise.resolve(null),
    // Pre-0031 databases (or a failed read) just send the name-only header.
    getClientBranding(admin, client.id).catch(() => null),
    // Nice to have: a failure drops the block, never the e-mail.
    loadDigestOccasions(admin, client, today, panelUrl).catch((): DigestOccasion[] => []),
  ]);

  // Keep only what happened in or after the reported week - a two-week-old
  // milestone is not news on Monday.
  const records = recordsAll.filter((r) => r.achievedOn !== null && r.achievedOn >= week.start).slice(0, 3);

  // Only what someone logged by hand and marked visible: automatic campaign
  // detections are heuristics, and a wrong one in an e-mail can't be undone.
  const agencyWork = workAll
    .filter((e) => e.visibleToClient)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 5)
    .map(({ date, title, category }) => ({ date, title, category }));

  const brand = emailBrand(branding?.logoUrl, brandEmailTone(branding?.brandColor));

  return {
    clientName: client.name,
    week,
    story: {
      ...story,
      facts: story.facts.map((f) =>
        f.change ? { ...f, change: { ...f.change, text: weekly(f.change.text) } } : f
      ),
      watch: story.watch ? weekly(story.watch) : null,
    },
    records,
    spendMinorUnits: kpis.spendMinorUnits.value,
    prevSpendMinorUnits: kpis.spendMinorUnits.previous,
    // Open the panel on the very week the e-mail describes (same custom range,
    // same previous-week baseline). The default "last 30 days" view showed
    // different totals, so the e-mail looked wrong next to the panel.
    dashboardUrl: `${panelUrl}/${client.slug}?from=${week.start}&to=${week.end}`,
    agencyWork,
    brand,
    occasions,
    netProfit,
  };
}

/** The week's net profit and the week before's, from the Wynik page's model (lib/daily-net/load). */
async function weeklyNetProfit(clientId: string, week: DigestWeek): Promise<WeeklyNetLine | null> {
  const days = await loadNetProfitDays(clientId, week.prevStart, week.end);
  if (!days) return null;
  return weeklyNetLine({
    shop: true,
    cur: netProfitTotal(days, week.start, week.end),
    prev: netProfitTotal(days, week.prevStart, week.prevEnd),
  });
}

// ---- pure HTML builder ----

/** The logo as an e-mail can show it (lib/notify/email-brand.ts). */
export function emailLogoUrl(value: string | null | undefined): string | null {
  return brandEmailLogoUrl(value);
}

/**
 * The hero band: the client's deep brand-hued ink with cream text when they
 * have a colour (the brand itself is on the accent line above and on the
 * button - a full band of a saturated brand colour shouted), else the indigo
 * of the digest family. Exported for the monthly digest.
 */
export function heroStyle(brand: EmailBrand): { band: string; text: string; soft: string } {
  return brand.hero && brand.onHero
    ? { band: `background:${brand.hero}`, text: brand.onHero, soft: brand.onHero }
    : { band: "background:#4f46e5;background-image:linear-gradient(135deg,#4f46e5 0%,#7c3aed 100%)", text: "#ffffff", soft: "#e0e7ff" };
}

export function buttonColors(brand: EmailBrand): { bg: string; fg: string } {
  return brand.accent && brand.onAccent ? { bg: brand.accent, fg: brand.onAccent } : { bg: "#4f46e5", fg: "#ffffff" };
}
// Table-based layout with inline styles: e-mail clients (Gmail, Outlook)
// strip most <style> rules, so styling must live on the elements. Palette
// matches the alert e-mail in lib/notify/send.ts (slate + indigo). The
// helpers are exported for the monthly digest (lib/notify/monthly-digest.ts),
// so both e-mails look like one family.

export const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const TONE: Record<Tone, { fg: string }> = {
  good: { fg: "#15803d" },
  bad: { fg: "#b91c1c" },
  flat: { fg: "#475569" },
};

const RECORD_ICON: Record<RecordIcon, string> = {
  trophy: "🏆",
  flag: "🚩",
  sparkles: "✨",
  trending: "📈",
};

/** Accent stripe per number so the four tiles read as distinct at a glance. */
const FACT_ACCENT: Record<string, string> = {
  impressions: "#818cf8",
  clicks: "#4f46e5",
  sessions: "#0ea5e9",
  cpc: "#10b981",
  revenue: "#10b981",
  orders: "#4f46e5",
  roas: "#f59e0b",
  // Monthly digest tiles.
  spend: "#818cf8",
  ctr: "#10b981",
  sales: "#10b981",
};

function arrowFor(text: string): string {
  // "lepiej"/"słabiej": the monthly digest's CTR line.
  if (/więcej|drożej|lepiej/.test(text)) return "▲";
  if (/mniej|taniej|słabiej/.test(text)) return "▼";
  return "●";
}

/** "▲ o 16% więcej" in the tone colour + "niż tydzień wcześniej" muted, so
 *  the eye catches the direction first and the words still read naturally. */
function changeLine(change: NonNullable<StoryFact["change"]>): string {
  const { fg } = TONE[change.tone];
  const cut = change.text.indexOf(" niż ");
  const head = cut > 0 ? change.text.slice(0, cut) : change.text;
  const tail = cut > 0 ? change.text.slice(cut) : "";
  return `<div style="margin-top:10px;font-size:13px;line-height:1.45;color:#64748b"><span style="color:${fg};font-weight:700;white-space:nowrap">${arrowFor(change.text)}&nbsp;${esc(head)}</span>${esc(tail)}</div>`;
}

// Each tile is the <td> itself (not a nested table) so tiles in one row share
// the row height - no ragged bottoms when only one of them has a comparison.
function factTile(f: StoryFact): string {
  const accent = FACT_ACCENT[f.key] ?? "#4f46e5";
  return `
    <td class="tile" width="50%" valign="top" style="background:#f8fafc;border:1px solid #e2e8f0;border-top:4px solid ${accent};border-radius:14px;padding:16px 16px 18px">
      <div class="fact-value" style="font-size:30px;line-height:1.1;font-weight:800;color:#0f172a;letter-spacing:-0.5px;white-space:nowrap">${esc(f.value)}</div>
      <div style="margin-top:6px;font-size:14px;line-height:1.4;color:#334155">${esc(f.caption)}</div>
      ${f.change ? changeLine(f.change) : ""}
    </td>`;
}

export function factsGrid(facts: StoryFact[]): string {
  const rows: string[] = [];
  for (let i = 0; i < facts.length; i += 2) {
    const pair = facts.slice(i, i + 2);
    const cells = pair.map(factTile).join("");
    // Odd count: an empty cell keeps the last tile at half width.
    const filler = pair.length === 1 ? `<td width="50%">&nbsp;</td>` : "";
    rows.push(`<tr>${cells}${filler}</tr>`);
  }
  // border-spacing gives the gutters; Outlook ignores it and just butts the
  // tiles together, which still reads fine.
  return `<table class="grid" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:10px">${rows.join("")}</table>`;
}

export function sectionTitle(text: string): string {
  return `<div style="font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#64748b;margin:0 0 12px">${esc(text)}</div>`;
}

function winsList(wins: string[]): string {
  const rows = wins
    .map(
      (w) => `
      <tr>
        <td width="34" valign="top" style="padding:8px 0">
          <div style="width:24px;height:24px;border-radius:999px;background:#dcfce7;color:#15803d;text-align:center;line-height:24px;font-size:13px;font-weight:800">✓</div>
        </td>
        <td valign="top" style="padding:9px 0 8px;font-size:15px;line-height:1.5;color:#334155">${esc(w)}</td>
      </tr>`
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows}</table>`;
}

function recordsList(records: RecordItem[]): string {
  return records
    .map(
      (r, i) => `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:#fffbeb;border:1px solid #fde68a;border-radius:14px;margin-top:${i === 0 ? 0 : 10}px">
        <tr>
          <td width="56" valign="top" style="padding:16px 0 16px 16px">
            <div style="width:40px;height:40px;border-radius:12px;background:#fef3c7;text-align:center;line-height:40px;font-size:20px">${RECORD_ICON[r.icon] ?? "🏆"}</div>
          </td>
          <td valign="top" style="padding:16px 16px 16px 12px">
            <div style="font-size:15px;line-height:1.4;font-weight:700;color:#0f172a">${esc(r.title)}</div>
            <div style="margin-top:4px;font-size:13px;line-height:1.5;color:#57534e">${esc(r.detail)}</div>
          </td>
        </tr>
      </table>`
    )
    .join("");
}

const WORK_ICON: Record<AgencyWorkCategory, string> = {
  kampania: "📣",
  kreacja: "🎨",
  optymalizacja: "🛠️",
  raport: "📄",
  strona: "🌐",
  inne: "✨",
};

const DOW_SHORT = ["nd", "pon", "wt", "śr", "czw", "pt", "sob"];

function workList(items: NonNullable<WeeklyDigestContent["agencyWork"]>): string {
  const rows = items
    .map((w) => {
      const d = toDate(w.date);
      const day = `${DOW_SHORT[d.getUTCDay()]} ${d.getUTCDate()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      return `
      <tr>
        <td width="34" valign="top" style="padding:8px 0">
          <div style="width:24px;height:24px;border-radius:8px;background:#eef2ff;text-align:center;line-height:24px;font-size:13px">${WORK_ICON[w.category] ?? "✨"}</div>
        </td>
        <td valign="top" style="padding:9px 0 8px;font-size:15px;line-height:1.5;color:#334155">${esc(w.title)}</td>
        <td valign="top" align="right" style="padding:10px 0 8px 12px;font-size:12px;line-height:1.5;color:#94a3b8;white-space:nowrap">${esc(day)}</td>
      </tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows}</table>`;
}

const MONTHS_SHORT = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
const WEEKDAYS = ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"];

/**
 * "Najbliższe okazje": a small calendar leaf with the day, then the
 * occasion, the countdown, what to do that week (the detail line names the
 * phase) and a link to its step-by-step plan. The leaf's band and the link take the client's colour
 * when they have one (both checked for contrast in email-brand).
 */
function occasionsList(items: DigestOccasion[], brand: EmailBrand): string {
  const band = brand.hero && brand.onHero ? { bg: brand.hero, fg: brand.onHero } : { bg: "#4f46e5", fg: "#ffffff" };
  const link = brand.link ?? "#4338ca";
  return items
    .map((o, i) => {
      const d = toDate(o.start);
      const days = o.end === o.start ? WEEKDAYS[d.getUTCDay()] : weekRangePl(o.start, o.end, false);
      const when = `${o.approximate ? "termin przybliżony" : days} · ${o.until}`;
      const action = `${o.action.charAt(0).toUpperCase()}${o.action.slice(1)}.`;
      return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:#f8fafc;border:1px solid #e2e8f0;border-radius:14px;margin-top:${i === 0 ? 0 : 10}px">
        <tr>
          <td width="66" valign="top" style="padding:16px 0 16px 16px">
            <table role="presentation" width="50" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px">
              <tr><td align="center" style="background:${band.bg};color:${band.fg};border-radius:9px 9px 0 0;font-size:10px;line-height:18px;font-weight:700;letter-spacing:1px;text-transform:uppercase">${esc(MONTHS_SHORT[d.getUTCMonth()])}</td></tr>
              <tr><td align="center" style="font-size:21px;line-height:32px;font-weight:800;color:#0f172a">${d.getUTCDate()}</td></tr>
            </table>
          </td>
          <td valign="top" style="padding:15px 16px 16px 12px">
            <div style="font-size:15px;line-height:1.4;font-weight:700;color:#0f172a">${esc(o.name)}</div>
            <div style="margin-top:1px;font-size:13px;line-height:1.5;color:#64748b">${esc(when)}</div>
            <div style="margin-top:8px;font-size:14px;line-height:1.5;font-weight:600;color:#0f172a">${esc(action)}</div>
            <div style="margin-top:2px;font-size:13px;line-height:1.5;color:#64748b">${esc(o.detail)}</div>
            <a href="${esc(o.href)}" target="_blank" style="display:inline-block;margin-top:8px;font-size:13px;font-weight:700;color:${link};text-decoration:none">Plan promocji krok po kroku&nbsp;&rarr;</a>
          </td>
        </tr>
      </table>`;
    })
    .join("");
}

function spendRow(current: number, previous: number): string {
  const prev =
    previous > 0
      ? `<div style="margin-top:2px;font-size:12px;color:#94a3b8">tydzień wcześniej: ${esc(formatPlnWhole(previous))}</div>`
      : "";
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:1px solid #f1f5f9">
      <tr>
        <td valign="middle" style="padding:16px 0 0;font-size:14px;line-height:1.4;color:#475569">
          Budżet reklamowy wydany w tym tygodniu
          ${prev}
        </td>
        <td valign="middle" align="right" style="padding:16px 0 0;font-size:18px;font-weight:800;color:#0f172a;white-space:nowrap">${esc(formatPlnWhole(current))}</td>
      </tr>
    </table>`;
}

/**
 * "Zysk netto" under the spend: what stayed after VAT, the goods, returns,
 * fees and every ad channel, with the change against the week before in the
 * same "▲ o 8% więcej" form as the tiles. A loss is set in red.
 */
export function netProfitRow(line: WeeklyNetLine): string {
  const value = line.negative ? TONE.bad.fg : "#0f172a";
  let change = "";
  if (line.change) {
    const { fg } = TONE[line.change.tone];
    const cut = line.change.text.indexOf(" niż ");
    const head = cut > 0 ? line.change.text.slice(0, cut) : line.change.text;
    const tail = cut > 0 ? line.change.text.slice(cut) : "";
    const arrow = line.change.tone === "flat" ? "●" : line.change.tone === "good" ? "▲" : "▼";
    change = `<div style="margin-top:6px;font-size:13px;line-height:1.45;color:#64748b"><span style="color:${fg};font-weight:700;white-space:nowrap">${arrow}&nbsp;${esc(head)}</span>${esc(tail)}${
      line.previous ? ` (${esc(line.previous)})` : ""
    }</div>`;
  } else if (line.previous) {
    change = `<div style="margin-top:6px;font-size:12px;color:#94a3b8">tydzień wcześniej: ${esc(line.previous)}</div>`;
  }
  const note = line.note ? ` · ${esc(line.note)}` : "";
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:1px solid #f1f5f9;margin-top:16px">
      <tr>
        <td valign="top" style="padding:16px 12px 0 0;font-size:14px;line-height:1.4;color:#475569">
          Zysk netto w tym tygodniu
          <div style="margin-top:2px;font-size:12px;color:#94a3b8">po VAT, towarze, zwrotach, prowizjach i wszystkich reklamach${note}</div>
          ${change}
        </td>
        <td valign="top" align="right" style="padding:16px 0 0;font-size:18px;font-weight:800;color:${value};white-space:nowrap">${esc(line.value)}</td>
      </tr>
    </table>`;
}

export interface WeeklyDigestEmail {
  subject: string;
  /** Hidden inbox preview line. */
  preheader: string;
  html: string;
}

export function buildWeeklyDigestEmail(c: WeeklyDigestContent): WeeklyDigestEmail {
  const range = weekRangePl(c.week.start, c.week.end);
  const prevRange = weekRangePl(c.week.prevStart, c.week.prevEnd, false);
  const subject = `Twój tydzień w skrócie · ${c.clientName} (${weekRangeShort(
    c.week.start,
    c.week.end
  )})`;
  const preheader = c.story.headline;

  const section = (inner: string, top = 28) =>
    `<tr><td class="px" style="padding:${top}px 32px 0">${inner}</td></tr>`;

  const winsHtml = c.story.wins.length
    ? section(`${sectionTitle("Dobre wiadomości")}${winsList(c.story.wins)}`)
    : "";
  const workHtml = c.agencyWork?.length
    ? section(`${sectionTitle("Co zrobiliśmy w tym tygodniu")}${workList(c.agencyWork)}`)
    : "";
  const recordsHtml = c.records.length
    ? section(`${sectionTitle("Rekordy i kamienie milowe")}${recordsList(c.records)}`)
    : "";
  const watchHtml = c.story.watch
    ? section(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #f59e0b;border-radius:10px">
        <tr><td style="padding:14px 16px">
          <div style="font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#b45309">Pod lupą</div>
          <div style="margin-top:4px;font-size:14px;line-height:1.5;color:#334155">${esc(c.story.watch)}</div>
        </td></tr>
      </table>`)
    : "";

  const url = esc(c.dashboardUrl);
  const brand = c.brand ?? NO_EMAIL_BRAND;
  // A look ahead, after the look back: just before the button.
  const occasionsHtml = c.occasions?.length
    ? section(`${sectionTitle("Najbliższe okazje")}${occasionsList(c.occasions, brand)}`)
    : "";
  // A white strip with the client's logo above the hero (logos are usually
  // made for light backgrounds), then the thin accent line in the brand
  // colour; the hero itself is the deep brand-hued ink (heroStyle).
  const logoRow = brandHeaderRows(brand, c.clientName);
  const hero = heroStyle(brand);
  const button = buttonColors(brand);
  // Preheader padding stops clients from pulling body text into the preview.
  const preheaderPad = "&#847;&zwnj;&nbsp;".repeat(60);

  const html = `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<style>
  @media only screen and (max-width:480px) {
    .px { padding-left:20px !important; padding-right:20px !important; }
    .hero { padding:28px 20px 26px !important; }
    .headline { font-size:20px !important; }
    .gridwrap { padding-left:12px !important; padding-right:12px !important; }
    .grid { border-spacing:8px !important; }
    .tile { padding:14px 12px 16px !important; }
    .fact-value { font-size:24px !important; }
    .outer { padding:12px 8px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(preheader)}${preheaderPad}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#f1f5f9">
  <tr>
    <td class="outer" align="center" style="padding:32px 12px;font-family:${FONT}">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;border-collapse:separate;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden">
        ${logoRow}
        <tr>
          <td class="hero" style="${hero.band};padding:34px 32px 30px;color:${hero.text}">
            <div style="font-size:12px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${hero.soft}">Twój tydzień w skrócie</div>
            <div style="margin-top:8px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.4px;color:${hero.text}">${esc(c.clientName)}</div>
            <div style="margin-top:6px;font-size:14px;color:${hero.soft}">${esc(range)}</div>
          </td>
        </tr>
        ${section(
          `<div class="headline" style="font-size:22px;line-height:1.4;font-weight:700;color:#0f172a;letter-spacing:-0.2px">${esc(c.story.headline)}</div>`,
          30
        )}
        <tr><td class="gridwrap" style="padding:18px 22px 0">${factsGrid(c.story.facts)}</td></tr>
        ${section(spendRow(c.spendMinorUnits, c.prevSpendMinorUnits) + (c.netProfit ? netProfitRow(c.netProfit) : ""), 14)}
        ${winsHtml}
        ${workHtml}
        ${recordsHtml}
        ${watchHtml}
        ${occasionsHtml}
        <tr>
          <td class="px" align="center" style="padding:34px 32px 8px">
            <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate">
              <tr>
                <td align="center" style="border-radius:12px;background:${button.bg}">
                  <a href="${url}" target="_blank" style="display:inline-block;padding:16px 34px;font-family:${FONT};font-size:16px;font-weight:700;color:${button.fg};text-decoration:none;border-radius:12px">Zobacz pełny panel&nbsp;&rarr;</a>
                </td>
              </tr>
            </table>
            <div style="margin-top:10px;font-size:12px;color:#94a3b8">Wykresy, kampanie i ruch na stronie - wszystko w jednym miejscu.</div>
          </td>
        </tr>
        <tr>
          <td class="px" style="padding:28px 32px 26px">
            <div style="border-top:1px solid #f1f5f9;padding-top:18px;font-size:12px;line-height:1.6;color:#94a3b8;text-align:center">
              Porównanie z tygodniem ${esc(prevRange)}. Dane z kont reklamowych${c.netProfit ? ", ze sklepu" : ""} i Google Analytics 4.<br>
              Wysyłane automatycznie w każdy poniedziałek.
              Nie chcesz dostawać tego podsumowania? Daj znać swojemu opiekunowi w agencji.<br>
              <span style="color:#b6bfcc">${esc(KALEIDO_FOOTER)}</span>
            </div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return { subject, preheader, html };
}

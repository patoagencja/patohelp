// "Problemy kont reklamowych": a blocked or unpaid ad account, rejected ads
// and campaigns held back by their budget, as alerts in plain Polish. Pure
// and import-free except for types (no "@/", no date library): the unit
// tests run this file directly under Node's type stripping.
//
// The statuses are fetched by the Meta and Google syncs (never on page
// load) and kept per client and platform in report_cache
// (lib/integrations/account-status.ts); detectAnomalies reads the snapshots
// and puts these cards next to the other alerts, so they show on Alerty,
// in Dziś, on the bell and in the alert e-mails.
//
// Rules, plainly:
// - Pilne: the account itself stopped (blocked, held for review, a payment
//   that failed or an unpaid balance) - every ad on it is off.
// - Ważne: rejected ads in campaigns that spent in the last 7 days, and
//   campaigns Google marks as limited by budget (losing 10%+ of their
//   search views to it, or no share to judge by).
// - Informacja: everything else worth knowing - rejected ads in campaigns
//   that aren't spending, ads running with limits, a payment being settled,
//   a closed account that still spent this month.
// - An account that hasn't spent for 30 days is history: its status is
//   nobody's emergency. A check older than STALE_MS (the step didn't reach
//   the account, or it was deselected) says nothing either.
// - Client copy has no ids and no platform jargon; the ids, status codes
//   and policy topics go to `agencyNote` (Alerty for the agency, e-mails).

import type {
  AccountState,
  AccountStatusEntry,
  AccountStatusSnapshot,
  AdPlatform,
  BudgetLimitedCampaign,
  ProblemAd,
} from "../integrations/account-status";

export type ProblemSeverity = "critical" | "high" | "medium";

export interface AccountProblemAlert {
  /**
   * acct-<platform>-<account>-<state>, ads-<platform>, budget-<platform>:
   * the same while the problem lasts (notify-alerts e-mails it once).
   */
  id: string;
  kind: "account" | "ads" | "budget";
  platform: AdPlatform;
  severity: ProblemSeverity;
  scope: "client" | "campaign";
  /** Ends in " · Meta" / " · Google" (the card's platform tag). */
  scopeLabel: string;
  /** Anomaly.metric. */
  label: string;
  changePct: number;
  title: string;
  description: string;
  why: string;
  action: string;
  /** Ids, status codes and policy topics: the agency's view only. */
  agencyNote: string;
  /** First Warsaw day the problem was seen, and the card's "od 28.12". */
  since: string;
  sinceLabel: string;
}

export interface AccountProblemsInput {
  /** Warsaw today, yyyy-MM-dd. */
  today: string;
  nowMs: number;
  snapshots: ReadonlyArray<AccountStatusSnapshot | null | undefined>;
  /**
   * "<provider>|<campaign id>" -> spend in grosze over the last 7 and 30
   * full days (the alert scan's own ads_daily rows).
   */
  campaignSpend: ReadonlyMap<string, { d7: number; d30: number }>;
}

// ---- thresholds -------------------------------------------------------------

/** A check older than this says nothing (hourly checks; a day of missed runs). */
export const STALE_MS = 26 * 3_600_000;
/** An account that spent within this many days still matters. */
export const ACCOUNT_RECENT_DAYS = 30;
/** Rejected ads in a campaign that spent within this many days: Ważne. */
export const AD_SPEND_DAYS = 7;
/** A Meta ad updated within this many days counts even if its campaign never spent. */
export const FRESH_AD_DAYS = 14;
/** Budget-limited campaigns losing at least this share of search views: Ważne. */
export const HIGH_BUDGET_LOST = 0.1;
/** Campaigns named in a description; ads listed for the agency. */
const NAMED_CAMPAIGNS = 2;
const AGENCY_ITEMS = 6;

// ---- helpers ------------------------------------------------------------------

export function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Polish plural: 1 reklama, 2-4 reklamy, 5+ reklam (12-14 reklam). */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
}

const WARSAW_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Warsaw calendar day of a timestamp ("2026-12-29T08:00:00+0000"), or null. */
function warsawDayOf(iso: string | null | undefined): string | null {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? WARSAW_DAY.format(t) : null;
}

/** "od dziś", "od wczoraj", "od 28.12". */
export function sinceLabel(since: string, today: string): string {
  if (since >= today) return "od dziś";
  if (since === addDaysIso(today, -1)) return "od wczoraj";
  return `od ${Number(since.slice(8, 10))}.${since.slice(5, 7)}`;
}

/** Estimated clicks, rounded as a person would say them: 7, 12, 35, 140. */
export function roundClicks(n: number): number {
  if (n < 20) return Math.round(n);
  if (n < 100) return Math.round(n / 5) * 5;
  return Math.round(n / 10) * 10;
}

const groupThousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const wholePct = (share: number) => Math.round(share * 100);

// "Meta" takes feminine verbs in Polish (ta Meta), "Google" masculine.
const PLATFORM: Record<
  AdPlatform,
  { tag: string; name: string; rejected: string; blocked: string; held: string; blockedFor: string; rules: string }
> = {
  meta_ads: {
    tag: "Meta",
    name: "Meta",
    rejected: "Meta odrzuciła",
    blocked: "Meta zablokowała konto reklamowe",
    held: "Meta wstrzymała",
    blockedFor: "Meta zablokowała",
    rules: "zasadami Meta",
  },
  google_ads: {
    tag: "Google",
    name: "Google Ads",
    rejected: "Google odrzucił",
    blocked: "Google zawiesił konto reklamowe",
    held: "Google wstrzymał",
    blockedFor: "Google zablokował",
    rules: "zasadami Google",
  },
};

/** „Konto PL” or nothing (the account id never reaches the client). */
const quoted = (name: string | null) => (name ? `„${name}”` : null);

/** "„A”", "„A” i „B”", "„A”, „B” i 3 innych". */
function namesPhrase(names: string[], total: number): string {
  const shown = names.slice(0, NAMED_CAMPAIGNS).map((n) => `„${n}”`);
  const rest = total - shown.length;
  if (rest <= 0) return shown.length === 2 ? `${shown[0]} i ${shown[1]}` : shown[0] ?? "";
  return `${shown.join(", ")} i ${rest} ${plural(rest, "innej", "innych", "innych")}`;
}

function isFresh(entry: AccountStatusEntry, nowMs: number): boolean {
  const t = Date.parse(entry?.checkedAt ?? "");
  return Number.isFinite(t) && nowMs - t <= STALE_MS;
}

const URGENT_STATES: ReadonlySet<AccountState> = new Set<AccountState>(["disabled", "review", "payment_failed"]);
/** States in which nothing on the account runs: its ads and budgets are moot. */
const STOPPED_STATES: ReadonlySet<AccountState> = new Set<AccountState>(["disabled", "review", "closed"]);

// ---- account cards --------------------------------------------------------------

function accountCopy(
  platform: AdPlatform,
  e: AccountStatusEntry
): { title: string; description: string; why: string; action: string } {
  const p = PLATFORM[platform];
  const name = quoted(e.name);
  const fromAccount = name ? `z konta ${name}` : "z tego konta";
  const detail = e.statusDetail ?? "";
  const NO_ADS = "Dopóki to trwa, nikt nie zobaczy reklam z tego konta, a ruch z nich spadnie do zera.";
  switch (e.state) {
    case "disabled":
      return {
        title: p.blocked,
        description: `Reklamy ${fromAccount} się nie wyświetlają.`,
        why: NO_ADS,
        action:
          platform === "meta_ads"
            ? "Sprawdzamy powód blokady i składamy odwołanie w Meta. Damy znać, gdy konto znów zacznie działać."
            : "Sprawdzamy powód zawieszenia i wyjaśniamy go z Google. Damy znać, gdy konto znów zacznie działać.",
      };
    case "review":
      return {
        title: `${p.held} konto do weryfikacji`,
        description: `Reklamy ${fromAccount} nie wyświetlają się, dopóki ${p.tag} nie sprawdzi konta.`,
        why: NO_ADS,
        action: `Pilnujemy weryfikacji i odpowiadamy ${p.tag}, jeśli poprosi o dokumenty. Zwykle trwa to od kilku godzin do kilku dni.`,
      };
    case "payment_failed": {
      const pay =
        "Sprawdzamy, co z płatnością. Jeśli konto opłaca Twoja karta, sprawdź, czy jest ważna i ma środki - po spłacie reklamy ruszą same.";
      const why = "Bez opłaconej płatności reklamy przestają się wyświetlać, a ruch z nich spada do zera.";
      if (detail.includes("RISK_PAYMENT")) {
        return {
          title: `${p.blockedFor} konto z powodu płatności`,
          description: `Reklamy ${fromAccount} się nie wyświetlają.`,
          why,
          action: `Sprawdzamy powód blokady i wyjaśniamy go z ${p.tag}. Jeśli konto opłaca Twoja karta, sprawdź, czy jest ważna i ma środki.`,
        };
      }
      if (detail.includes("IN_GRACE_PERIOD")) {
        return {
          title: "Płatność za reklamy nie przeszła",
          description: `Nie udało się pobrać płatności za konto${name ? ` ${name}` : ""}. Reklamy jeszcze działają, ale wkrótce się zatrzymają.`,
          why,
          action: pay,
        };
      }
      return {
        title: "Nieopłacone saldo za reklamy",
        description: `${p.held} reklamy ${fromAccount}, bo nie udało się pobrać płatności.`,
        why,
        action: pay,
      };
    }
    case "payment_pending":
      return {
        title: "Płatność za reklamy w toku",
        description: `${p.tag} czeka na zaksięgowanie płatności za konto${name ? ` ${name}` : ""}. Reklamy działają.`,
        why: "Zwykle to kwestia godzin. Gdyby płatność nie przeszła, reklamy się zatrzymają.",
        action: "Obserwujemy. Jeśli płatność nie przejdzie, damy znać od razu.",
      };
    case "closed":
    default:
      return {
        title: "Konto reklamowe zamknięte",
        description: `Konto${name ? ` ${name}` : ""} jest zamknięte i nie wyświetla już reklam.`,
        why: "Jeśli działały na nim kampanie, ruch z nich się zatrzymał.",
        action: "Sprawdzamy, czy zamknięcie było zaplanowane. Jeśli nie, przeniesiemy kampanie na działające konto.",
      };
  }
}

function accountAlert(platform: AdPlatform, e: AccountStatusEntry, today: string): AccountProblemAlert | null {
  if (e.state === "active") return null;
  // An account that hasn't spent for a month is history, not an emergency.
  if (!e.lastSpendDay || e.lastSpendDay < addDaysIso(today, -ACCOUNT_RECENT_DAYS)) return null;
  const p = PLATFORM[platform];
  const since = e.stateSince && e.stateSince <= today ? e.stateSince : today;
  const copy = accountCopy(platform, e);
  return {
    id: `acct-${platform}-${e.accountId}-${e.state}`,
    kind: "account",
    platform,
    severity: URGENT_STATES.has(e.state) ? "critical" : "medium",
    scope: "client",
    scopeLabel: `${e.name ? `Konto „${e.name}”` : "Konto reklamowe"} · ${p.tag}`,
    label: "Konto reklamowe",
    // Every ad of the account is off: ahead of other cards of its severity.
    changePct: URGENT_STATES.has(e.state) ? 100 : 0,
    ...copy,
    agencyNote: `${p.name}, konto ${e.accountId}${e.name ? ` „${e.name}”` : ""}: ${e.statusDetail ?? e.state}. Ostatnie wydatki: ${e.lastSpendDay}.`,
    since,
    sinceLabel: sinceLabel(since, today),
  };
}

// ---- rejected ads ---------------------------------------------------------------

interface AdHit {
  ad: ProblemAd;
  accountId: string;
  d7: number;
  d30: number;
}

function adsAlert(
  platform: AdPlatform,
  entries: AccountStatusEntry[],
  input: AccountProblemsInput,
  since: string | undefined
): AccountProblemAlert | null {
  const freshFrom = input.nowMs - FRESH_AD_DAYS * 86_400_000;
  const hits: AdHit[] = [];
  let more = 0;
  for (const e of entries) {
    if (STOPPED_STATES.has(e.state)) continue;
    more += e.adsMore ?? 0;
    for (const ad of e.ads ?? []) {
      const spend = ad.campaignId ? input.campaignSpend.get(`${platform}|${ad.campaignId}`) : undefined;
      const d7 = spend?.d7 ?? 0;
      const d30 = spend?.d30 ?? 0;
      // Google is asked about enabled ads in enabled campaigns only; Meta
      // lists rejected ads of long-dead campaigns too: those need spend this
      // month, or a rejection fresh enough to be a new launch held back.
      const updated = ad.updatedAt ? Date.parse(ad.updatedAt) : NaN;
      const relevant =
        platform === "google_ads" || d30 > 0 || (Number.isFinite(updated) && updated >= freshFrom);
      if (relevant) hits.push({ ad, accountId: e.accountId, d7, d30 });
    }
  }
  if (!hits.length) return null;

  const p = PLATFORM[platform];
  const rejected = hits.filter((h) => h.ad.kind === "disapproved");
  const limited = hits.filter((h) => h.ad.kind === "limited");
  const spending = rejected.filter((h) => h.d7 > 0);

  // Campaigns, the ones spending most first.
  const byCampaign = new Map<string, { name: string; d7: number; d30: number }>();
  for (const h of hits) {
    const key = h.ad.campaignId ?? `?${h.ad.adId}`;
    const c = byCampaign.get(key) ?? { name: h.ad.campaignName ?? "kampania bez nazwy", d7: 0, d30: 0 };
    c.d7 = Math.max(c.d7, h.d7);
    c.d30 = Math.max(c.d30, h.d30);
    byCampaign.set(key, c);
  }
  const campaigns = [...byCampaign.values()].sort((a, b) => b.d7 - a.d7 || b.d30 - a.d30);
  const single = campaigns.length === 1;

  let title: string;
  let description: string;
  let why: string;
  let action: string;
  if (rejected.length) {
    const n = rejected.length;
    title = `${p.rejected} ${n} ${plural(n, "reklamę", "reklamy", "reklam")}`;
    const stillRunning = spending.length
      ? single
        ? ", a kampania wciąż działa i traci przez to zasięg"
        : ", a część kampanii wciąż działa i traci przez to zasięg"
      : "";
    description = `${n === 1 ? "Odrzucona reklama się nie wyświetla" : "Odrzucone reklamy się nie wyświetlają"}${stillRunning}.`;
    if (limited.length) {
      const l = limited.length;
      description += ` Do tego ${l} ${plural(l, "reklama wyświetla", "reklamy wyświetlają", "reklam wyświetla")} się z ograniczeniami.`;
    }
    why =
      "Odrzucona reklama do nikogo nie dociera. Gdy w kampanii nie zostaje żadna działająca reklama, kampania przestaje się wyświetlać.";
    action = `Poprawiamy reklamy zgodnie z ${p.rules} albo składamy odwołanie, jeśli odrzucenie jest niesłuszne.`;
  } else {
    const l = limited.length;
    title = `${l} ${plural(l, "reklama wyświetla", "reklamy wyświetlają", "reklam wyświetla")} się z ograniczeniami`;
    description = `${p.tag} pokazuje ${l === 1 ? "ją" : "je"} tylko części osób albo nie we wszystkich miejscach.`;
    why = "Reklama z ograniczeniami dociera do mniejszej liczby osób, niż mogłaby.";
    action = "Sprawdzamy, co ogranicza reklamy, i poprawiamy je tam, gdzie się da.";
  }
  if (!single) description += ` Dotyczy kampanii ${namesPhrase(campaigns.map((c) => c.name), campaigns.length)}.`;

  const listed = [...rejected, ...limited]
    .sort((a, b) => b.d7 - a.d7 || b.d30 - a.d30)
    .slice(0, AGENCY_ITEMS)
    .map((h) => {
      const name = h.ad.adName ? ` „${h.ad.adName}”` : "";
      const camp = h.ad.campaignId ? `, kampania ${h.ad.campaignId}` : "";
      const why = h.ad.reasons.length ? `: ${h.ad.reasons.join(", ")}` : "";
      return `reklama ${h.ad.adId}${name} (konto ${h.accountId}${camp}) ${h.ad.status}${why}`;
    });
  const rest = hits.length + more - listed.length;
  // since.ads stays put while ANY problem ad is listed - and Meta keeps
  // listing rejected ads of campaigns that stopped long ago (until 90 days
  // after their last update), which this card ignores. A new rejection
  // weeks later would inherit that old day, and notify-alerts would take an
  // e-mail about an earlier problem as "already told". The ads that count
  // here were rejected no earlier than their oldest update, so the day
  // moves up to that (ads without an update time keep the stored day).
  const stored = since && since <= input.today ? since : input.today;
  const updated = hits.map((h) => warsawDayOf(h.ad.updatedAt));
  const floor = updated.every((d): d is string => d !== null)
    ? updated.reduce((a, b) => (b < a ? b : a))
    : null;
  const day = floor && floor > stored && floor <= input.today ? floor : stored;
  return {
    id: `ads-${platform}`,
    kind: "ads",
    platform,
    severity: spending.length ? "high" : "medium",
    scope: single ? "campaign" : "client",
    scopeLabel: `${single ? campaigns[0].name : `${campaigns.length} ${plural(campaigns.length, "kampania", "kampanie", "kampanii")}`} · ${p.tag}`,
    label: "Reklamy",
    changePct: 0,
    title,
    description,
    why,
    action,
    agencyNote: `${p.name}: ${listed.join("; ")}${rest > 0 ? `; i ${rest} więcej` : ""}.`,
    since: day,
    sinceLabel: sinceLabel(day, input.today),
  };
}

// ---- budget-limited campaigns ------------------------------------------------------

function budgetAlert(
  platform: AdPlatform,
  entries: AccountStatusEntry[],
  input: AccountProblemsInput,
  since: string | undefined
): AccountProblemAlert | null {
  const items: Array<{ c: BudgetLimitedCampaign; accountId: string }> = [];
  for (const e of entries) {
    if (STOPPED_STATES.has(e.state) || e.state === "payment_failed") continue;
    for (const c of e.budget ?? []) items.push({ c, accountId: e.accountId });
  }
  if (!items.length) return null;
  items.sort(
    (a, b) => (b.c.lostClicksPerDay ?? -1) - (a.c.lostClicksPerDay ?? -1) || b.c.costMicros - a.c.costMicros
  );

  const p = PLATFORM[platform];
  const k = items.length;
  const single = k === 1;
  const total = items.reduce((s, i) => s + Math.max(0, i.c.lostClicksPerDay ?? 0), 0);
  const shown = total >= 1 ? roundClicks(total) : null;
  const clicksWord = (n: number) => plural(n, "kliknięcie", "kliknięcia", "kliknięć");
  // No share to judge by: trust the platform's own "limited by budget".
  const serious = items.some((i) => i.c.budgetLostShare === null || i.c.budgetLostShare >= HIGH_BUDGET_LOST);
  const topLost = Math.max(0, ...items.map((i) => i.c.budgetLostShare ?? 0));

  let title: string;
  let description: string;
  if (single) {
    const c = items[0].c;
    title = shown ? `Za mały budżet: tracisz ok. ${shown} ${clicksWord(shown)} dziennie` : "Budżet ogranicza kampanię";
    description =
      c.budgetLostShare !== null && c.budgetLostShare > 0
        ? `Dzienny budżet kończy się, zanim reklama dotrze do wszystkich zainteresowanych: kampania traci ok. ${wholePct(c.budgetLostShare)}% wyświetleń w wyszukiwarce.`
        : `${p.tag} ocenia, że kampania mogłaby dotrzeć do większej liczby osób, ale ogranicza ją dzienny budżet.`;
  } else {
    // The count is on the card's scope line ("Google · 3 kampanie"): the
    // headline stays short enough for two lines on a phone.
    title = shown
      ? `Za mały budżet: tracisz ok. ${shown} ${clicksWord(shown)} dziennie`
      : `Budżet ogranicza ${k} ${plural(k, "kampanię", "kampanie", "kampanii")}`;
    const estimated = items.filter((i) => i.c.lostClicksPerDay !== null && i.c.lostClicksPerDay >= 1);
    description = "Dzienne budżety kończą się, zanim reklamy dotrą do wszystkich zainteresowanych.";
    if (estimated.length) {
      const [first, second] = estimated;
      const n1 = roundClicks(first.c.lostClicksPerDay ?? 0);
      description += ` Najwięcej traci „${first.c.campaignName}” (ok. ${n1} ${clicksWord(n1)} dziennie)`;
      description += second ? `, dalej „${second.c.campaignName}” (ok. ${roundClicks(second.c.lostClicksPerDay ?? 0)}).` : ".";
    } else {
      description += ` Dotyczy kampanii ${namesPhrase(items.map((i) => i.c.campaignName), k)}.`;
    }
  }

  const listed = items.slice(0, AGENCY_ITEMS).map(({ c, accountId }) => {
    const parts = [
      `${c.primaryStatus ?? "LIMITED"} / BUDGET_CONSTRAINED`,
      c.budgetLostShare !== null ? `utracony udział w wyświetleniach (budżet) ${wholePct(c.budgetLostShare)}%` : null,
      c.impressionShare !== null ? `udział w wyświetleniach ${wholePct(c.impressionShare)}%` : null,
      `7 dni: ${groupThousands(c.clicks)} kliknięć`,
      c.lostClicksPerDay !== null ? `szacunek: -${c.lostClicksPerDay.toFixed(1).replace(".", ",")} kliknięć/dzień` : null,
    ].filter(Boolean);
    return `kampania ${c.campaignId} „${c.campaignName}”${c.channel ? ` (${c.channel})` : ""}, konto ${accountId}: ${parts.join(", ")}`;
  });
  const rest = k - listed.length;
  const day = since && since <= input.today ? since : input.today;
  return {
    id: `budget-${platform}`,
    kind: "budget",
    platform,
    severity: serious ? "high" : "medium",
    scope: single ? "campaign" : "client",
    scopeLabel: `${single ? items[0].c.campaignName : `${k} ${plural(k, "kampania", "kampanie", "kampanii")}`} · ${p.tag}`,
    label: "Budżet",
    changePct: topLost * 100,
    title,
    description,
    why: "Część osób, które szukają tego, co oferujesz, nie zobaczy reklamy, bo dzienny budżet skończył się wcześniej.",
    action:
      "Sprawdzamy, czy warto podnieść budżet albo przesunąć go z kampanii, które radzą sobie słabiej. Każdą zmianę budżetu najpierw z Tobą uzgodnimy.",
    agencyNote: `${p.name}: ${listed.join("; ")}${rest > 0 ? `; i ${rest} więcej` : ""}.`,
    since: day,
    sinceLabel: sinceLabel(day, input.today),
  };
}

// ---- all ------------------------------------------------------------------------

/**
 * Every account problem worth a card, per platform: the accounts that
 * stopped, then one card for rejected ads and one for budget-limited
 * campaigns. Fresh checks only (STALE_MS).
 */
export function accountProblemAlerts(input: AccountProblemsInput): AccountProblemAlert[] {
  const out: AccountProblemAlert[] = [];
  for (const snap of input.snapshots) {
    if (!snap || !snap.accounts) continue;
    const platform = snap.platform;
    if (!PLATFORM[platform]) continue;
    const entries = Object.values(snap.accounts).filter((e) => e && isFresh(e, input.nowMs));
    for (const e of entries) {
      const a = accountAlert(platform, e, input.today);
      if (a) out.push(a);
    }
    const ads = adsAlert(platform, entries, input, snap.since?.ads);
    if (ads) out.push(ads);
    const budget = budgetAlert(platform, entries, input, snap.since?.budget);
    if (budget) out.push(budget);
  }
  return out;
}

/**
 * Spend per campaign over the last 7 and 30 full days (before `today`) from
 * ads_daily-shaped rows, keyed "<provider>|<campaign id>".
 */
export function campaignSpendFromRows(
  rows: ReadonlyArray<Record<string, unknown>>,
  today: string
): Map<string, { d7: number; d30: number }> {
  const from7 = addDaysIso(today, -AD_SPEND_DAYS);
  const from30 = addDaysIso(today, -ACCOUNT_RECENT_DAYS);
  const out = new Map<string, { d7: number; d30: number }>();
  for (const r of rows) {
    const date = String(r.date ?? "");
    if (!date || date >= today || date < from30) continue;
    const spend = Number(r.spend_minor_units) || 0;
    if (spend <= 0) continue;
    const key = `${String(r.provider ?? "")}|${String(r.campaign_id ?? "")}`;
    const cur = out.get(key) ?? { d7: 0, d30: 0 };
    cur.d30 += spend;
    if (date >= from7) cur.d7 += spend;
    out.set(key, cur);
  }
  return out;
}

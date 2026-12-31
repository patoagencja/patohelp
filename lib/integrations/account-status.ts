// Ad account health ("Problemy kont reklamowych"): what the Meta and Google
// syncs learn about an ad account's status, its rejected ads and its
// budget-limited campaigns, turned into one small snapshot per client and
// platform. Pure and import-free (no "@/", no date library): the unit tests
// run this file directly under Node's type stripping, with fixture API
// payloads. The calls live in meta-ads.ts / google-ads.ts, the cron step in
// account-status-sync.ts; the alerts are worded in lib/alerts/account-problems.ts.
//
// The snapshot is kept in report_cache under a "sync:" key (sync-state.ts):
// no migration, service role only, and a reader that can't read it simply
// has nothing to say.

export type AdPlatform = "meta_ads" | "google_ads";

/**
 * - active: nothing wrong with the account itself;
 * - disabled: blocked / suspended by the platform (ads don't run);
 * - review: held for a risk review (ads don't run meanwhile);
 * - payment_failed: a payment didn't go through or the balance is unpaid;
 * - payment_pending: a payment is being settled (ads still run);
 * - closed: closed / cancelled (usually on purpose).
 */
export type AccountState = "active" | "disabled" | "review" | "payment_failed" | "payment_pending" | "closed";

export interface ProblemAd {
  adId: string;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  /** disapproved: rejected, doesn't run. limited: runs with limits / has an issue. */
  kind: "disapproved" | "limited";
  /** The platform's own status word, for the agency ("DISAPPROVED"). */
  status: string;
  /** Policy topics / review feedback, for the agency. */
  reasons: string[];
  /** Meta's updated_time (a fresh rejection of an ad that never ran). */
  updatedAt: string | null;
}

export interface BudgetLimitedCampaign {
  campaignId: string;
  campaignName: string;
  /** "SEARCH", "PERFORMANCE_MAX"... */
  channel: string | null;
  /** campaign.primary_status ("LIMITED"), for the agency. */
  primaryStatus: string | null;
  /** Last 7 days. */
  clicks: number;
  costMicros: number;
  /** Search impression share and the part lost to budget, 0-1 (null: Google gave none). */
  impressionShare: number | null;
  budgetLostShare: number | null;
  /** Clicks a day the budget costs (estimate); null when Google gives no shares. */
  lostClicksPerDay: number | null;
}

export interface AccountStatusEntry {
  accountId: string;
  name: string | null;
  /** When this account was last checked (ISO). */
  checkedAt: string;
  state: AccountState;
  /** The platform's status words, for the agency: "account_status 3 (UNSETTLED)". */
  statusDetail: string | null;
  /** First Warsaw day the current non-active state was seen. */
  stateSince: string | null;
  ads: ProblemAd[];
  /** Problem ads beyond the stored list. */
  adsMore: number;
  budget: BudgetLimitedCampaign[];
  /** Newest Warsaw day the sync saw this account spend anything. */
  lastSpendDay: string | null;
}

export interface AccountStatusSnapshot {
  v: 1;
  platform: AdPlatform;
  updatedAt: string;
  accounts: Record<string, AccountStatusEntry>;
  /**
   * First Warsaw day each platform-wide problem was seen, kept while it
   * lasts: the alert says "od 28.12" and notify-alerts e-mails it once.
   */
  since: { ads?: string; budget?: string };
}

/** report_cache key (sync-state prefixes "sync:"). */
export const accountStatusKey = (platform: AdPlatform) => `account-status:${platform}`;

/** Ads kept per account (the alert names a few; the agency gets the ids). */
export const MAX_ADS_PER_ACCOUNT = 20;
/** Budget-limited campaigns kept per account. */
export const MAX_BUDGET_PER_ACCOUNT = 20;
/** An account is checked again after this (two 30-minute runs). */
export const CHECK_EVERY_MS = 55 * 60_000;
/** Meta: ads updated within this many days are asked about (older ones are long settled). */
export const ADS_UPDATED_WITHIN_DAYS = 90;

// ---- small helpers ------------------------------------------------------------

const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const cut = (s: string, max = 120) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The later of two yyyy-MM-dd days (null = unknown). */
export function laterDay(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
}

// ---- Meta -----------------------------------------------------------------------

/** account_status values (Graph API AdAccount). */
const META_ACCOUNT_STATUS: Record<number, string> = {
  1: "ACTIVE",
  2: "DISABLED",
  3: "UNSETTLED",
  7: "PENDING_RISK_REVIEW",
  8: "PENDING_SETTLEMENT",
  9: "IN_GRACE_PERIOD",
  100: "PENDING_CLOSURE",
  101: "CLOSED",
  201: "ANY_ACTIVE",
  202: "ANY_CLOSED",
};

/** disable_reason values (Graph API AdAccount). */
const META_DISABLE_REASON: Record<number, string> = {
  0: "NONE",
  1: "ADS_INTEGRITY_POLICY",
  2: "ADS_IP_REVIEW",
  3: "RISK_PAYMENT",
  4: "GRAY_ACCOUNT_SHUT_DOWN",
  5: "ADS_AFC_REVIEW",
  6: "BUSINESS_INTEGRITY_RAR",
  7: "PERMANENT_CLOSE",
  8: "UNUSED_RESELLER_ACCOUNT",
  9: "UNUSED_ACCOUNT",
  10: "UMBRELLA_AD_ACCOUNT",
  11: "BUSINESS_MANAGER_INTEGRITY_POLICY",
  12: "MISREPRESENTED_AD_ACCOUNT",
  13: "AOAB_DESHARE_LEGAL_ENTITY",
  14: "CTX_THREAD_REVIEW",
  15: "COMPROMISED_AD_ACCOUNT",
};

/** disable_reason values that mean "closed for disuse / on purpose", not a block. */
const META_CLOSED_REASONS = new Set([7, 8, 9]);

/**
 * The account's state from account_status + disable_reason. A disabled
 * account whose reason is payment risk is a payment problem (the client's
 * card is what to check), one closed for disuse is closed.
 */
export function metaAccountState(accountStatus: unknown, disableReason: unknown): { state: AccountState; detail: string } {
  const code = Math.round(num(accountStatus));
  const reason = disableReason === null || disableReason === undefined ? null : Math.round(num(disableReason));
  const statusWord = META_ACCOUNT_STATUS[code] ?? "UNKNOWN";
  const reasonWord = reason !== null && reason !== 0 ? META_DISABLE_REASON[reason] ?? "UNKNOWN" : null;
  const detail = `account_status ${code} (${statusWord})${reasonWord ? `, disable_reason ${reason} (${reasonWord})` : ""}`;
  let state: AccountState;
  switch (code) {
    case 1:
    case 201:
      state = "active";
      break;
    case 2:
      state = reason === 3 ? "payment_failed" : reason !== null && META_CLOSED_REASONS.has(reason) ? "closed" : "disabled";
      break;
    case 3:
    case 9:
      state = "payment_failed";
      break;
    case 7:
      state = "review";
      break;
    case 8:
      state = "payment_pending";
      break;
    case 100:
    case 101:
    case 202:
      state = "closed";
      break;
    default:
      // A status we don't know is not a problem we can word: say nothing.
      state = "active";
  }
  return { state, detail };
}

/** ad_review_feedback ({ global: { "<policy>": "<text>" }, placement_specific: {...} }) -> policy names. */
function reviewFeedbackReasons(v: unknown): string[] {
  if (!isObj(v)) return [];
  const out: string[] = [];
  const add = (o: unknown) => {
    if (!isObj(o)) return;
    for (const k of Object.keys(o)) if (k) out.push(cut(k, 80));
  };
  add(v.global);
  if (isObj(v.placement_specific)) for (const p of Object.values(v.placement_specific)) add(p);
  return out;
}

/** issues_info ([{ error_summary, error_message }]) -> short texts. */
function issueReasons(v: unknown): string[] {
  const out: string[] = [];
  for (const i of list(v)) {
    if (!isObj(i)) continue;
    const t = str(i.error_summary) ?? str(i.error_message);
    if (t) out.push(cut(t, 80));
  }
  return out;
}

/**
 * Ads of /act_<id>/ads asked with effective_status DISAPPROVED / WITH_ISSUES.
 * DISAPPROVED = rejected (doesn't run); WITH_ISSUES = runs badly or not at
 * all for a fixable reason - treated as "limited". Anything else Meta sends
 * back is ignored.
 */
export function parseMetaAds(rows: unknown): ProblemAd[] {
  const out: ProblemAd[] = [];
  for (const r of list(rows)) {
    if (!isObj(r)) continue;
    const id = str(r.id);
    const status = str(r.effective_status);
    if (!id || (status !== "DISAPPROVED" && status !== "WITH_ISSUES")) continue;
    const campaign = isObj(r.campaign) ? r.campaign : null;
    const reasons = [...new Set([...reviewFeedbackReasons(r.ad_review_feedback), ...issueReasons(r.issues_info)])];
    out.push({
      adId: id,
      adName: str(r.name),
      campaignId: str(r.campaign_id) ?? str(campaign?.id),
      campaignName: str(campaign?.name),
      kind: status === "DISAPPROVED" ? "disapproved" : "limited",
      status,
      reasons: reasons.slice(0, 5),
      updatedAt: str(r.updated_time),
    });
  }
  return out;
}

// ---- Google ---------------------------------------------------------------------

// The API library returns enums as numbers; REST JSON can carry the names.
// Values checked against google-ads-api's enums (v24).
const GOOGLE_CUSTOMER_STATUS: Record<number, string> = {
  0: "UNSPECIFIED",
  1: "UNKNOWN",
  2: "ENABLED",
  3: "CANCELED",
  4: "SUSPENDED",
  5: "CLOSED",
};
const GOOGLE_PRIMARY_STATUS: Record<number, string> = {
  0: "UNSPECIFIED",
  1: "UNKNOWN",
  2: "ELIGIBLE",
  3: "PAUSED",
  4: "REMOVED",
  5: "ENDED",
  6: "PENDING",
  7: "MISCONFIGURED",
  8: "LIMITED",
  9: "LEARNING",
  10: "NOT_ELIGIBLE",
};
/** CampaignPrimaryStatusReason.BUDGET_CONSTRAINED. */
const BUDGET_CONSTRAINED = 11;
const GOOGLE_APPROVAL: Record<number, string> = {
  0: "UNSPECIFIED",
  1: "UNKNOWN",
  2: "DISAPPROVED",
  3: "APPROVED_LIMITED",
  4: "APPROVED",
  5: "AREA_OF_INTEREST_ONLY",
};
const GOOGLE_CHANNEL: Record<number, string> = {
  2: "SEARCH",
  3: "DISPLAY",
  4: "SHOPPING",
  5: "HOTEL",
  6: "VIDEO",
  7: "MULTI_CHANNEL",
  8: "LOCAL",
  9: "SMART",
  10: "PERFORMANCE_MAX",
  11: "LOCAL_SERVICES",
  13: "TRAVEL",
  14: "DEMAND_GEN",
};

/** An enum value as its name, whether it came as a number or a string. */
function enumName(v: unknown, names: Record<number, string>): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number" || /^\d+$/.test(String(v))) return names[Number(v)] ?? `UNKNOWN_${v}`;
  return String(v);
}

/** budget_lost / search_impression_share as Google sends them: fractions 0-1, else unknown. */
function share(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

/**
 * Google caps reported shares: 0.0999 means "below 10%", 0.9001 "above 90%".
 * A capped impression share makes lost / share meaningless (anything from
 * 1x to 10x), so no estimate then.
 */
const CAPPED_LOW_SHARE = 0.1;

/**
 * Clicks a day the budget costs: the clicks of the impressions lost to
 * budget at the campaign's own click rate. Lost impressions = impressions x
 * lost / share (share = impressions / eligible, lost = lost / eligible).
 * null when Google gives no shares, or a capped share.
 */
export function lostClicksPerDay(clicks7d: number, impressionShare: number | null, budgetLost: number | null): number | null {
  if (impressionShare === null || budgetLost === null) return null;
  if (impressionShare < CAPPED_LOW_SHARE || budgetLost <= 0) return null;
  return ((clicks7d / 7) * budgetLost) / impressionShare;
}

export interface GoogleCampaignHealth {
  /** customer.status as a state; null = no campaign row carried it. */
  state: AccountState | null;
  detail: string | null;
  name: string | null;
  budget: BudgetLimitedCampaign[];
  /** Cost of the enabled campaigns over the 7 days, micros. */
  costMicros: number;
}

/** customer.status -> state (SUSPENDED is a block; CANCELED / CLOSED are closed). */
export function googleCustomerState(status: unknown): { state: AccountState; detail: string } | null {
  const word = enumName(status, GOOGLE_CUSTOMER_STATUS);
  if (!word) return null;
  const detail = `customer.status ${word}`;
  if (word === "SUSPENDED") return { state: "disabled", detail };
  if (word === "CANCELED" || word === "CLOSED") return { state: "closed", detail };
  return { state: "active", detail };
}

/**
 * Rows of the campaign health query (enabled campaigns with cost over the
 * last 7 days): customer status and name, and the campaigns Google marks
 * BUDGET_CONSTRAINED, with the clicks their budget costs.
 */
export function parseGoogleCampaigns(rows: unknown): GoogleCampaignHealth {
  let state: AccountState | null = null;
  let detail: string | null = null;
  let name: string | null = null;
  let costMicros = 0;
  const budget: BudgetLimitedCampaign[] = [];
  for (const r of list(rows)) {
    if (!isObj(r)) continue;
    const customer = isObj(r.customer) ? r.customer : {};
    const campaign = isObj(r.campaign) ? r.campaign : {};
    const metrics = isObj(r.metrics) ? r.metrics : {};
    if (state === null) {
      const s = googleCustomerState(customer.status);
      if (s) ({ state, detail } = s);
    }
    name = name ?? str(customer.descriptive_name);
    const cost = num(metrics.cost_micros);
    costMicros += cost;
    const reasons = list(campaign.primary_status_reasons).map((x) =>
      typeof x === "number" || /^\d+$/.test(String(x)) ? Number(x) : String(x)
    );
    const constrained = reasons.some((x) => x === BUDGET_CONSTRAINED || x === "BUDGET_CONSTRAINED");
    const id = str(campaign.id);
    if (!constrained || !id || cost <= 0) continue;
    const clicks = num(metrics.clicks);
    const impressionShare = share(metrics.search_impression_share);
    const budgetLostShare = share(metrics.search_budget_lost_impression_share);
    budget.push({
      campaignId: id,
      campaignName: str(campaign.name) ?? id,
      channel: enumName(campaign.advertising_channel_type, GOOGLE_CHANNEL),
      primaryStatus: enumName(campaign.primary_status, GOOGLE_PRIMARY_STATUS),
      clicks,
      costMicros: cost,
      impressionShare,
      budgetLostShare,
      lostClicksPerDay: lostClicksPerDay(clicks, impressionShare, budgetLostShare),
    });
  }
  // The most clicks lost first; campaigns without an estimate after, by cost.
  budget.sort(
    (a, b) => (b.lostClicksPerDay ?? -1) - (a.lostClicksPerDay ?? -1) || b.costMicros - a.costMicros
  );
  return { state, detail, name, budget: budget.slice(0, MAX_BUDGET_PER_ACCOUNT), costMicros };
}

/**
 * Rows of the ad policy query (enabled ads in enabled ad groups and
 * campaigns, approval DISAPPROVED / APPROVED_LIMITED): the ad, its campaign
 * and the policy topics behind the decision.
 */
export function parseGoogleAds(rows: unknown): ProblemAd[] {
  const out: ProblemAd[] = [];
  const seen = new Set<string>();
  for (const r of list(rows)) {
    if (!isObj(r)) continue;
    const aga = isObj(r.ad_group_ad) ? r.ad_group_ad : {};
    const ad = isObj(aga.ad) ? aga.ad : {};
    const policy = isObj(aga.policy_summary) ? aga.policy_summary : {};
    const campaign = isObj(r.campaign) ? r.campaign : {};
    const adGroup = isObj(r.ad_group) ? r.ad_group : {};
    const status = enumName(policy.approval_status, GOOGLE_APPROVAL);
    const id = str(ad.id);
    if (!id || (status !== "DISAPPROVED" && status !== "APPROVED_LIMITED")) continue;
    // The same ad can sit in two ad groups: keyed by group too.
    const key = `${str(adGroup.id) ?? ""}~${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const topics = list(policy.policy_topic_entries)
      .map((e) => (isObj(e) ? str(e.topic) : null))
      .filter((t): t is string => !!t)
      .map((t) => cut(t, 80));
    out.push({
      adId: id,
      adName: str(ad.name) ?? str(adGroup.name),
      campaignId: str(campaign.id),
      campaignName: str(campaign.name),
      kind: status === "DISAPPROVED" ? "disapproved" : "limited",
      status,
      reasons: [...new Set(topics)].slice(0, 5),
      updatedAt: null,
    });
  }
  return out;
}

// ---- snapshot -------------------------------------------------------------------

/**
 * The newest day an account delivered on, from the sync's own active-day
 * cache (sync-state ActiveDayCache: "from..to" runs or single days).
 */
export function newestActiveDay(cache: unknown, accountId: string): string | null {
  if (!isObj(cache) || !isObj(cache.byAccount)) return null;
  const hit = cache.byAccount[accountId];
  if (!isObj(hit)) return null;
  let best: string | null = null;
  for (const item of list(hit.active)) {
    if (typeof item !== "string") continue;
    const end = item.includes("..") ? item.split("..")[1] : item;
    if (/^\d{4}-\d{2}-\d{2}$/.test(end)) best = laterDay(best, end);
  }
  return best;
}

/** What one check of one account found. `ads: null` = the ad listing failed (keep the last one). */
export interface AccountCheck {
  accountId: string;
  name: string | null;
  state: AccountState;
  statusDetail: string | null;
  ads: ProblemAd[] | null;
  adsMore?: number;
  budget: BudgetLimitedCampaign[] | null;
}

/** Whether `entry` should be checked again now (never checked, or CHECK_EVERY_MS ago). */
export function isCheckDue(entry: Pick<AccountStatusEntry, "checkedAt"> | null | undefined, nowMs: number): boolean {
  if (!entry) return true;
  const t = Date.parse(entry.checkedAt);
  return !Number.isFinite(t) || nowMs - t >= CHECK_EVERY_MS;
}

/**
 * Accounts in the order a budgeted step should check them: never checked
 * first, then the longest ago; accounts checked within CHECK_EVERY_MS are
 * left out.
 */
export function dueAccounts(ids: readonly string[], prev: AccountStatusSnapshot | null, nowMs: number): string[] {
  const at = (id: string) => {
    const t = Date.parse(prev?.accounts?.[id]?.checkedAt ?? "");
    return Number.isFinite(t) ? t : 0;
  };
  return ids
    .filter((id) => isCheckDue(prev?.accounts?.[id], nowMs))
    .map((id, i) => ({ id, i, t: at(id) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.id);
}

/** A snapshot read from storage, or null when it isn't one of ours. */
export function readSnapshot(v: unknown, platform: AdPlatform): AccountStatusSnapshot | null {
  if (!isObj(v) || v.v !== 1 || v.platform !== platform || !isObj(v.accounts)) return null;
  return {
    v: 1,
    platform,
    updatedAt: String(v.updatedAt ?? ""),
    accounts: v.accounts as Record<string, AccountStatusEntry>,
    since: isObj(v.since) ? (v.since as AccountStatusSnapshot["since"]) : {},
  };
}

/**
 * The next snapshot: the previous one limited to the selected accounts,
 * this run's checks laid over it, and the newest spend day each account
 * was seen on (`spentOn`, from the sync's own rows and caches).
 * - a state that stays the same keeps the day it was first seen;
 * - a failed ad listing (ads: null) keeps the last list;
 * - since.ads / since.budget start the first day any account shows that
 *   problem and are kept while any does.
 */
export function mergeAccountStatus(
  prev: AccountStatusSnapshot | null,
  platform: AdPlatform,
  checks: readonly AccountCheck[],
  opts: { selected: readonly string[]; nowIso: string; today: string; spentOn?: ReadonlyMap<string, string | null> }
): AccountStatusSnapshot {
  const selected = new Set(opts.selected);
  const accounts: Record<string, AccountStatusEntry> = {};
  for (const [id, e] of Object.entries(prev?.accounts ?? {})) {
    if (selected.has(id) && isObj(e)) accounts[id] = { ...e };
  }
  for (const c of checks) {
    if (!selected.has(c.accountId)) continue;
    const old = accounts[c.accountId];
    const sameState = old && old.state === c.state;
    accounts[c.accountId] = {
      accountId: c.accountId,
      name: c.name ?? old?.name ?? null,
      checkedAt: opts.nowIso,
      state: c.state,
      statusDetail: c.statusDetail,
      stateSince: c.state === "active" ? null : sameState && old.stateSince ? old.stateSince : opts.today,
      ads: c.ads ? c.ads.slice(0, MAX_ADS_PER_ACCOUNT) : old?.ads ?? [],
      adsMore: c.ads ? Math.max(0, c.ads.length - MAX_ADS_PER_ACCOUNT) + (c.adsMore ?? 0) : old?.adsMore ?? 0,
      budget: c.budget ? c.budget.slice(0, MAX_BUDGET_PER_ACCOUNT) : old?.budget ?? [],
      lastSpendDay: old?.lastSpendDay ?? null,
    };
  }
  for (const [id, day] of opts.spentOn ?? []) {
    const e = accounts[id];
    if (e && day) e.lastSpendDay = laterDay(e.lastSpendDay, day);
  }
  const all = Object.values(accounts);
  const anyAds = all.some((e) => (e.ads?.length ?? 0) > 0);
  const anyBudget = all.some((e) => (e.budget?.length ?? 0) > 0);
  return {
    v: 1,
    platform,
    updatedAt: opts.nowIso,
    accounts,
    since: {
      ...(anyAds ? { ads: prev?.since?.ads ?? opts.today } : {}),
      ...(anyBudget ? { budget: prev?.since?.budget ?? opts.today } : {}),
    },
  };
}

/** Whether writing `next` over `prev` changes anything but the timestamp. */
export function snapshotChanged(prev: AccountStatusSnapshot | null, next: AccountStatusSnapshot): boolean {
  if (!prev) return true;
  const strip = (s: AccountStatusSnapshot) => JSON.stringify({ ...s, updatedAt: "" });
  return strip(prev) !== strip(next);
}

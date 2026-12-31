import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  CHECK_EVERY_MS,
  MAX_ADS_PER_ACCOUNT,
  dueAccounts,
  googleCustomerState,
  isCheckDue,
  lostClicksPerDay,
  mergeAccountStatus,
  metaAccountState,
  newestActiveDay,
  parseGoogleAds,
  parseGoogleCampaigns,
  parseMetaAds,
  readSnapshot,
  snapshotChanged,
  type AccountCheck,
  type AccountStatusSnapshot,
  type ProblemAd,
} from "./account-status.ts";

// Fixture payloads shaped like the Graph API / Google Ads API answers.
// Every id and name here is fictional.

describe("metaAccountState", () => {
  test("active", () => {
    assert.deepEqual(metaAccountState(1, 0), { state: "active", detail: "account_status 1 (ACTIVE)" });
  });
  test("disabled for an integrity policy is a block", () => {
    const s = metaAccountState(2, 1);
    assert.equal(s.state, "disabled");
    assert.equal(s.detail, "account_status 2 (DISABLED), disable_reason 1 (ADS_INTEGRITY_POLICY)");
  });
  test("disabled for payment risk is a payment problem", () => {
    assert.equal(metaAccountState(2, 3).state, "payment_failed");
  });
  test("disabled for disuse is closed, not blocked", () => {
    assert.equal(metaAccountState(2, 9).state, "closed");
    assert.equal(metaAccountState(2, 7).state, "closed");
  });
  test("unsettled and grace period are failed payments", () => {
    assert.equal(metaAccountState(3, 0).state, "payment_failed");
    assert.equal(metaAccountState("9", null).state, "payment_failed");
    assert.match(metaAccountState(9, null).detail, /IN_GRACE_PERIOD/);
  });
  test("risk review, settlement pending, closure", () => {
    assert.equal(metaAccountState(7, 0).state, "review");
    assert.equal(metaAccountState(8, 0).state, "payment_pending");
    assert.equal(metaAccountState(100, 0).state, "closed");
    assert.equal(metaAccountState(101, 0).state, "closed");
  });
  test("an unknown status is never worded as a problem", () => {
    assert.equal(metaAccountState(55, 0).state, "active");
    assert.equal(metaAccountState(undefined, undefined).state, "active");
  });
});

describe("parseMetaAds", () => {
  const rows = [
    {
      id: "120200000000000101",
      name: "Drzwi Lipa | wideo 15 s",
      effective_status: "DISAPPROVED",
      campaign_id: "120200000000000001",
      campaign: { id: "120200000000000001", name: "Drzwi Lipa | Ruch" },
      ad_review_feedback: {
        global: { "Misleading Claims": "Ad text makes claims that ..." },
        placement_specific: { instagram: { "Text in Image": "..." } },
      },
      updated_time: "2026-12-29T10:15:00+0000",
    },
    {
      id: "120200000000000102",
      name: "Drzwi Lipa | karuzela",
      effective_status: "WITH_ISSUES",
      campaign_id: "120200000000000001",
      issues_info: [{ error_code: 1487, error_summary: "Pixel not firing", level: "AD" }],
    },
    // Meta sends back what was asked; anything else is ignored.
    { id: "120200000000000103", effective_status: "ACTIVE" },
    { effective_status: "DISAPPROVED" },
    "garbage",
  ];
  test("rejected and with-issues ads, with their reasons", () => {
    const ads = parseMetaAds(rows);
    assert.equal(ads.length, 2);
    assert.deepEqual(ads[0], {
      adId: "120200000000000101",
      adName: "Drzwi Lipa | wideo 15 s",
      campaignId: "120200000000000001",
      campaignName: "Drzwi Lipa | Ruch",
      kind: "disapproved",
      status: "DISAPPROVED",
      reasons: ["Misleading Claims", "Text in Image"],
      updatedAt: "2026-12-29T10:15:00+0000",
    });
    assert.equal(ads[1].kind, "limited");
    assert.deepEqual(ads[1].reasons, ["Pixel not firing"]);
    assert.equal(ads[1].campaignName, null);
  });
  test("not a list: nothing", () => {
    assert.deepEqual(parseMetaAds(null), []);
    assert.deepEqual(parseMetaAds({ data: [] }), []);
  });
});

describe("Google", () => {
  test("customer status (numeric enums from the library, names from REST)", () => {
    assert.equal(googleCustomerState(2)?.state, "active");
    assert.equal(googleCustomerState(4)?.state, "disabled");
    assert.equal(googleCustomerState("SUSPENDED")?.detail, "customer.status SUSPENDED");
    assert.equal(googleCustomerState(3)?.state, "closed");
    assert.equal(googleCustomerState("CLOSED")?.state, "closed");
    assert.equal(googleCustomerState(undefined), null);
  });

  test("lost clicks: clicks of the impressions lost to budget", () => {
    // 700 clicks a week = 100 a day at 50% share, 25% lost to budget:
    // eligible = 2x shown, lost = half of shown -> 50 clicks a day.
    assert.equal(lostClicksPerDay(700, 0.5, 0.25), 50);
    assert.equal(lostClicksPerDay(700, null, 0.25), null);
    assert.equal(lostClicksPerDay(700, 0.5, null), null);
    // Google's "<10%" (0.0999) can't be divided by.
    assert.equal(lostClicksPerDay(700, 0.0999, 0.5), null);
    assert.equal(lostClicksPerDay(700, 0.5, 0), null);
  });

  const campaignRows = [
    {
      customer: { status: 2, descriptive_name: "Drzwi Lipa PL" },
      campaign: {
        id: "21000000001",
        name: "Search | Drzwi zewnętrzne",
        advertising_channel_type: 2,
        primary_status: 8,
        primary_status_reasons: [11, 13],
      },
      metrics: {
        cost_micros: "350000000",
        clicks: 700,
        impressions: 14000,
        search_impression_share: 0.5,
        search_budget_lost_impression_share: 0.25,
      },
    },
    {
      customer: { status: 2, descriptive_name: "Drzwi Lipa PL" },
      campaign: {
        id: "21000000002",
        name: "PMax | Drzwi",
        advertising_channel_type: "PERFORMANCE_MAX",
        primary_status: "LIMITED",
        primary_status_reasons: ["BUDGET_CONSTRAINED"],
      },
      metrics: { cost_micros: 120000000, clicks: 90 },
    },
    // Limited by something else: not a budget problem.
    {
      customer: { status: 2 },
      campaign: { id: "21000000003", name: "Search | Brand", primary_status: 8, primary_status_reasons: [8] },
      metrics: { cost_micros: 5000000, clicks: 40, search_impression_share: 0.9001 },
    },
    // Budget-constrained but no cost in the window (query guards this too).
    {
      campaign: { id: "21000000004", name: "Search | Stara", primary_status_reasons: [11] },
      metrics: { cost_micros: 0, clicks: 0 },
    },
  ];

  test("campaign health: status, name, budget-limited campaigns", () => {
    const h = parseGoogleCampaigns(campaignRows);
    assert.equal(h.state, "active");
    assert.equal(h.name, "Drzwi Lipa PL");
    assert.equal(h.costMicros, 475000000);
    assert.equal(h.budget.length, 2);
    const [search, pmax] = h.budget;
    assert.equal(search.campaignId, "21000000001");
    assert.equal(search.channel, "SEARCH");
    assert.equal(search.primaryStatus, "LIMITED");
    assert.equal(search.lostClicksPerDay, 50);
    // PMax has no search shares: limited, without an estimate.
    assert.equal(pmax.channel, "PERFORMANCE_MAX");
    assert.equal(pmax.lostClicksPerDay, null);
    assert.equal(pmax.budgetLostShare, null);
  });

  test("a suspended customer", () => {
    const h = parseGoogleCampaigns([{ customer: { status: 4 }, campaign: { id: "1" }, metrics: { cost_micros: 1 } }]);
    assert.equal(h.state, "disabled");
    assert.equal(h.detail, "customer.status SUSPENDED");
  });

  test("no rows: nothing known about the customer", () => {
    const h = parseGoogleCampaigns([]);
    assert.equal(h.state, null);
    assert.deepEqual(h.budget, []);
  });

  test("ad policy rows", () => {
    const ads = parseGoogleAds([
      {
        campaign: { id: "21000000001", name: "Search | Drzwi zewnętrzne" },
        ad_group: { id: "1300000001", name: "Drzwi antywłamaniowe" },
        ad_group_ad: {
          ad: { id: "700000000001", name: "" },
          policy_summary: {
            approval_status: 2,
            policy_topic_entries: [{ topic: "DESTINATION_NOT_WORKING", type: 2 }, { topic: "DESTINATION_NOT_WORKING" }],
          },
        },
      },
      {
        campaign: { id: "21000000001", name: "Search | Drzwi zewnętrzne" },
        ad_group: { id: "1300000002", name: "Drzwi do mieszkania" },
        ad_group_ad: {
          ad: { id: "700000000002", name: "RSA 2" },
          policy_summary: { approval_status: "APPROVED_LIMITED", policy_topic_entries: [{ topic: "TRADEMARKS_IN_AD_TEXT" }] },
        },
      },
      // Approved: ignored.
      { ad_group_ad: { ad: { id: "700000000003" }, policy_summary: { approval_status: 4 } } },
    ]);
    assert.equal(ads.length, 2);
    assert.equal(ads[0].kind, "disapproved");
    assert.equal(ads[0].status, "DISAPPROVED");
    // No ad name (responsive search ads have none): the ad group names it.
    assert.equal(ads[0].adName, "Drzwi antywłamaniowe");
    assert.deepEqual(ads[0].reasons, ["DESTINATION_NOT_WORKING"]);
    assert.equal(ads[1].kind, "limited");
    assert.equal(ads[1].adName, "RSA 2");
  });
});

describe("snapshot", () => {
  const ad = (n: number, campaignId = "c1"): ProblemAd => ({
    adId: `a${n}`,
    adName: `Reklama ${n}`,
    campaignId,
    campaignName: "Kampania",
    kind: "disapproved",
    status: "DISAPPROVED",
    reasons: [],
    updatedAt: null,
  });
  const check = (over: Partial<AccountCheck> = {}): AccountCheck => ({
    accountId: "act_100",
    name: "Konto A",
    state: "active",
    statusDetail: "account_status 1 (ACTIVE)",
    ads: [],
    budget: [],
    ...over,
  });
  const opts = (over: Partial<Parameters<typeof mergeAccountStatus>[3]> = {}) => ({
    selected: ["act_100", "act_200"],
    nowIso: "2026-12-30T10:00:00.000Z",
    today: "2026-12-30",
    ...over,
  });

  test("a new problem starts today, a lasting one keeps its first day", () => {
    const first = mergeAccountStatus(null, "meta_ads", [check({ state: "payment_failed", ads: [ad(1)] })], opts());
    assert.equal(first.accounts.act_100.stateSince, "2026-12-30");
    assert.equal(first.since.ads, "2026-12-30");
    const next = mergeAccountStatus(
      first,
      "meta_ads",
      [check({ state: "payment_failed", ads: [ad(1), ad(2)] })],
      opts({ today: "2027-01-02", nowIso: "2027-01-02T10:00:00.000Z" })
    );
    assert.equal(next.accounts.act_100.stateSince, "2026-12-30");
    assert.equal(next.since.ads, "2026-12-30");
    // Another state is another problem.
    const changed = mergeAccountStatus(next, "meta_ads", [check({ state: "disabled" })], opts({ today: "2027-01-03" }));
    assert.equal(changed.accounts.act_100.stateSince, "2027-01-03");
    // Back to active: no since, and no ads -> no ads since either.
    const ok = mergeAccountStatus(changed, "meta_ads", [check()], opts({ today: "2027-01-04" }));
    assert.equal(ok.accounts.act_100.stateSince, null);
    assert.equal(ok.since.ads, undefined);
  });

  test("a failed ad listing keeps the last one", () => {
    const first = mergeAccountStatus(null, "meta_ads", [check({ ads: [ad(1)] })], opts());
    const next = mergeAccountStatus(first, "meta_ads", [check({ ads: null })], opts());
    assert.equal(next.accounts.act_100.ads.length, 1);
  });

  test("ads are capped, the rest counted", () => {
    const many = Array.from({ length: MAX_ADS_PER_ACCOUNT + 3 }, (_, i) => ad(i));
    const s = mergeAccountStatus(null, "meta_ads", [check({ ads: many, adsMore: 2 })], opts());
    assert.equal(s.accounts.act_100.ads.length, MAX_ADS_PER_ACCOUNT);
    assert.equal(s.accounts.act_100.adsMore, 5);
  });

  test("deselected accounts are dropped; unchecked ones kept; spend days move forward", () => {
    const first = mergeAccountStatus(
      null,
      "google_ads",
      [check({ accountId: "act_100" }), check({ accountId: "act_200" }), check({ accountId: "act_300" })],
      opts({ selected: ["act_100", "act_200", "act_300"], spentOn: new Map([["act_100", "2026-12-20"]]) })
    );
    assert.deepEqual(Object.keys(first.accounts).sort(), ["act_100", "act_200", "act_300"]);
    assert.equal(first.accounts.act_100.lastSpendDay, "2026-12-20");
    const next = mergeAccountStatus(first, "google_ads", [], opts({
      spentOn: new Map<string, string | null>([["act_100", "2026-12-10"], ["act_200", "2026-12-29"], ["act_999", "2026-12-29"]]),
    }));
    assert.deepEqual(Object.keys(next.accounts).sort(), ["act_100", "act_200"]);
    // Never backwards.
    assert.equal(next.accounts.act_100.lastSpendDay, "2026-12-20");
    assert.equal(next.accounts.act_200.lastSpendDay, "2026-12-29");
    assert.equal(next.accounts.act_200.checkedAt, first.accounts.act_200.checkedAt);
  });

  test("changed: only content, not the timestamp", () => {
    const a = mergeAccountStatus(null, "meta_ads", [check()], opts());
    const b = mergeAccountStatus(a, "meta_ads", [], opts({ nowIso: "2026-12-30T11:00:00.000Z" }));
    assert.equal(snapshotChanged(a, b), false);
    assert.equal(snapshotChanged(null, b), true);
    const c = mergeAccountStatus(b, "meta_ads", [check({ state: "review" })], opts());
    assert.equal(snapshotChanged(b, c), true);
  });

  test("due accounts: never checked first, then the oldest; recent ones skipped", () => {
    const snap: AccountStatusSnapshot = mergeAccountStatus(null, "meta_ads", [check({ accountId: "act_200" })], opts());
    snap.accounts.act_100 = { ...snap.accounts.act_200, accountId: "act_100", checkedAt: "2026-12-30T07:00:00.000Z" };
    const now = Date.parse("2026-12-30T10:20:00Z");
    // act_200 checked 20 min ago: not due. act_300 never checked: first.
    assert.deepEqual(dueAccounts(["act_100", "act_200", "act_300"], snap, now), ["act_300", "act_100"]);
    assert.equal(isCheckDue(null, now), true);
    assert.equal(isCheckDue({ checkedAt: new Date(now - CHECK_EVERY_MS).toISOString() }, now), true);
    assert.equal(isCheckDue({ checkedAt: new Date(now - 60_000).toISOString() }, now), false);
  });

  test("readSnapshot: only our own shape, per platform", () => {
    const s = mergeAccountStatus(null, "meta_ads", [check()], opts());
    assert.ok(readSnapshot(JSON.parse(JSON.stringify(s)), "meta_ads"));
    assert.equal(readSnapshot(s, "google_ads"), null);
    assert.equal(readSnapshot({ v: 2 }, "meta_ads"), null);
    assert.equal(readSnapshot(null, "meta_ads"), null);
  });

  test("newest active day from the sync's delivery cache", () => {
    const cache = {
      day: "2026-12-30",
      byAccount: { act_100: { from: "2026-01-01", to: "2026-12-28", active: ["2026-03-01..2026-03-10", "2026-12-01", "2026-11-02..2026-11-30"] } },
    };
    assert.equal(newestActiveDay(cache, "act_100"), "2026-12-01");
    assert.equal(newestActiveDay(cache, "act_200"), null);
    assert.equal(newestActiveDay(null, "act_100"), null);
  });
});

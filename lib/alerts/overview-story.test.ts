import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  attentionAlerts,
  attentionSummary,
  needsAttention,
  noticeTellsCause,
  noticedSourceOf,
  outageAlertFor,
  outageKindOf,
  planOverview,
  planToday,
  streakMetricOf,
  tellsSameDrop,
  type StoryAlert,
  type StoryDiagnosis,
} from "./overview-story.ts";

// The demo shop on 31.12: the cart guard, a 7-day sales streak, Meta's
// pixel, the shop feed, Analytics, a cost spike and a burned-out creative.
const CART: StoryAlert = { id: "flow-checkout-202612311200", severity: "critical" };
const STREAK: StoryAlert = {
  id: "streak-sales-2026-12-24",
  severity: "critical",
  streak: { start: "2026-12-24", end: "2026-12-30" },
};
const PIXEL: StoryAlert = { id: "flow-meta-pixel-202612310900", severity: "high" };
const FEED: StoryAlert = { id: "flow-shop-feed-202612311112", severity: "high" };
const GA4: StoryAlert = { id: "flow-ga4-202612311355", severity: "high" };
const COST: StoryAlert = { id: "cost-cpc-camp-7-2026-12-28", severity: "high" };
const BURNOUT: StoryAlert = { id: "burnout-adset-3-2026-12-26", severity: "high" };
const FYI: StoryAlert = { id: "camp-9-ctr", severity: "medium" };
const DEMO = [CART, STREAK, PIXEL, FEED, GA4, COST, BURNOUT, FYI];

const drop = (over: Partial<StoryDiagnosis> = {}): StoryDiagnosis => ({
  key: "sales",
  dates: ["2026-12-28", "2026-12-29", "2026-12-30"],
  likely: { id: "spend" },
  ...over,
});

describe("one count for 'needs a look'", () => {
  test("Pilne + Ważne count, FYI-level alerts don't", () => {
    assert.equal(needsAttention("critical"), true);
    assert.equal(needsAttention("high"), true);
    assert.equal(needsAttention("medium"), false);
    assert.equal(attentionAlerts(DEMO).length, 7);
    assert.deepEqual(attentionSummary(DEMO), { attention: 7, urgent: true });
    assert.deepEqual(attentionSummary([PIXEL, FYI]), { attention: 1, urgent: false });
    assert.deepEqual(attentionSummary([]), { attention: 0, urgent: false });
  });

  test("the overview's total never drops the streak the diagnosis tells", () => {
    const plan = planOverview({ alerts: DEMO, diagnosis: drop() });
    assert.equal(plan.total, 7);
    assert.equal(plan.urgent, true);
    assert.equal(planToday({ alerts: DEMO, diagnosis: drop() }).total, 7);
  });
});

describe("the drop is told once", () => {
  test("streak ids carry their metric", () => {
    assert.equal(streakMetricOf("streak-sales-2026-12-24"), "sales");
    assert.equal(streakMetricOf("streak-cpc-2026-12-29"), "cpc");
    assert.equal(streakMetricOf("camp-7-clicks"), null);
    assert.equal(streakMetricOf("streak-sales"), null);
  });

  test("same key result on overlapping days", () => {
    assert.equal(tellsSameDrop(STREAK, drop()), true);
    // A shop's orders and sales are one key result.
    assert.equal(tellsSameDrop({ ...STREAK, id: "streak-orders-2026-12-24" }, drop()), true);
    assert.equal(tellsSameDrop(STREAK, drop({ key: "orders" })), true);
    // Yesterday's window inside a week-long streak.
    assert.equal(tellsSameDrop(STREAK, drop({ dates: ["2026-12-30"] })), true);
  });

  test("a different metric, other days or no diagnosis are not the same drop", () => {
    assert.equal(tellsSameDrop(STREAK, null), false);
    assert.equal(tellsSameDrop(STREAK, drop({ key: "sessions" })), false);
    assert.equal(tellsSameDrop({ ...STREAK, id: "streak-purchases-2026-12-24" }, drop()), false);
    assert.equal(tellsSameDrop({ ...STREAK, id: "streak-clicks-2026-12-24" }, drop({ key: "sessions" })), false);
    assert.equal(tellsSameDrop({ ...STREAK, streak: { start: "2026-12-20", end: "2026-12-26" } }, drop()), false);
    assert.equal(tellsSameDrop(CART, drop()), false);
    assert.equal(tellsSameDrop(STREAK, drop({ dates: [] })), false);
  });

  test("without its days, a streak runs from its id's day to yesterday", () => {
    assert.equal(tellsSameDrop({ id: "streak-sessions-2026-12-29", severity: "high" }, drop({ key: "sessions" })), true);
    assert.equal(tellsSameDrop({ id: "streak-sessions-2026-12-31", severity: "high" }, drop({ key: "sessions" })), false);
  });

  test("Przegląd: the streak leaves the alert line, not the count", () => {
    const lead = planOverview({ alerts: [STREAK, PIXEL], diagnosis: drop() }).lead;
    assert.equal(lead, PIXEL);
    // Only the streak open: the card tells it, no line at all.
    const only = planOverview({ alerts: [STREAK], diagnosis: drop() });
    assert.equal(only.lead, null);
    assert.equal(only.total, 1);
    // No diagnosis: the streak leads as before.
    assert.equal(planOverview({ alerts: [PIXEL, STREAK], diagnosis: null }).lead, STREAK);
  });

  test("Przegląd without a diagnosis: the first Pilne alert, else the first one", () => {
    assert.equal(planOverview({ alerts: DEMO, diagnosis: null }).lead, CART);
    assert.equal(planOverview({ alerts: [PIXEL, FEED], diagnosis: null }).lead, PIXEL);
    assert.equal(planOverview({ alerts: [FYI], diagnosis: null }).lead, null);
    assert.equal(planOverview({ alerts: [FYI], diagnosis: null }).seenAbove, null);
  });

  test("Dziś: the diagnosis row stands in for the streak, after the Pilne ones", () => {
    const plan = planToday({ alerts: DEMO, diagnosis: drop() });
    assert.deepEqual(plan.rows, [CART, null, PIXEL, FEED]);
    // Seven open: the cart, the streak (told by the row) and two Ważne on the list.
    assert.equal(plan.hidden, 3);
    assert.equal(plan.seenAbove, null);
  });

  test("Dziś without a diagnosis: Pilne then Ważne, at most three", () => {
    const plan = planToday({ alerts: [PIXEL, CART, FEED, GA4, FYI], diagnosis: null });
    assert.deepEqual(plan.rows, [CART, PIXEL, FEED]);
    assert.equal(plan.hidden, 1);
    assert.equal(plan.total, 4);
  });
});

describe("an outage is told once", () => {
  test("alert ids name their outage", () => {
    assert.equal(outageKindOf("site-down-2026-12-31T09:20"), "site");
    assert.equal(outageKindOf("flow-ga4-202612311355"), "ga4");
    assert.equal(outageKindOf("flow-checkout-202612311200"), "checkout");
    assert.equal(outageKindOf("flow-shop-feed-202612311112"), "shop-feed");
    assert.equal(outageKindOf("flow-meta-pixel-202612310900"), null);
    assert.equal(outageKindOf("streak-sales-2026-12-24"), null);
  });

  test("the open alert of the outage the diagnosis leads with", () => {
    const site: StoryAlert = { id: "site-down-2026-12-30T12:20", severity: "critical" };
    const d = drop({ likely: { id: "tracking", tracking: "site" } });
    assert.equal(outageAlertFor([CART, site], d), site);
    assert.equal(outageAlertFor([CART], d), null);
    assert.equal(outageAlertFor([site], drop()), null);
    // The inferred "tag or site" cause names no outage.
    assert.equal(outageAlertFor([site, GA4], drop({ likely: { id: "tracking", tracking: "visits" } })), null);
  });

  test("Przegląd: the card refers to the outage on the line above", () => {
    const site: StoryAlert = { id: "site-down-2026-12-30T12:20", severity: "critical" };
    const plan = planOverview({ alerts: [CART, site, PIXEL], diagnosis: drop({ likely: { id: "tracking", tracking: "site" } }) });
    // Both Pilne: the one behind the drop leads, so "wyżej" holds.
    assert.equal(plan.lead, site);
    assert.equal(plan.seenAbove, "alert");
  });

  test("Przegląd: a Ważne outage under a Pilne alert is told by the card in full", () => {
    const plan = planOverview({ alerts: [CART, GA4], diagnosis: drop({ key: "sessions", likely: { id: "tracking", tracking: "ga4" } }) });
    assert.equal(plan.lead, CART);
    assert.equal(plan.seenAbove, null);
    const alone = planOverview({ alerts: [PIXEL, GA4], diagnosis: drop({ key: "sessions", likely: { id: "tracking", tracking: "ga4" } }) });
    assert.equal(alone.lead, GA4);
    assert.equal(alone.seenAbove, "alert");
  });

  test("Dziś: the outage row moves above the diagnosis it explains", () => {
    const d = drop({ key: "sessions", likely: { id: "tracking", tracking: "ga4" } });
    const plan = planToday({ alerts: [CART, PIXEL, GA4, FEED], diagnosis: d });
    assert.deepEqual(plan.rows, [CART, GA4, null, PIXEL]);
    assert.equal(plan.seenAbove, "alert");
    assert.equal(plan.hidden, 1);
    // Off the list (past three): nothing to point at.
    const far = planToday({ alerts: [CART, PIXEL, FEED, GA4], diagnosis: d });
    assert.deepEqual(far.rows, [CART, null, PIXEL, FEED]);
    assert.equal(far.seenAbove, null);
  });

  test("the health notice already says the key's source isn't syncing", () => {
    const d = drop({ key: "sessions", likely: { id: "tracking", tracking: "incomplete", source: "ga4" } });
    assert.equal(noticeTellsCause(d, ["ga4"]), true);
    assert.equal(noticeTellsCause(d, ["ads"]), false);
    assert.equal(noticeTellsCause(d, []), false);
    // The shop's own feed has no health notice.
    assert.equal(noticeTellsCause(drop({ likely: { id: "tracking", tracking: "incomplete", source: "shop" } }), ["ga4", "ads"]), false);
    assert.equal(noticeTellsCause(drop({ likely: { id: "tracking", tracking: "site" } }), ["ga4"]), false);
    assert.equal(planOverview({ alerts: [], diagnosis: d, noticed: ["ga4"] }).seenAbove, "notice");
    assert.equal(planToday({ alerts: [PIXEL], diagnosis: d, noticed: ["ga4"] }).seenAbove, "notice");
  });

  test("providers map to the sources the notice names", () => {
    assert.equal(noticedSourceOf("ga4"), "ga4");
    assert.equal(noticedSourceOf("meta_ads"), "ads");
    assert.equal(noticedSourceOf("google_ads"), "ads");
    assert.equal(noticedSourceOf("tiktok_ads"), "ads");
    assert.equal(noticedSourceOf("merchant"), null);
  });
});

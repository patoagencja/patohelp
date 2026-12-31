import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  accountProblemAlerts,
  addDaysIso,
  campaignSpendFromRows,
  plural,
  roundClicks,
  sinceLabel,
  STALE_MS,
  type AccountProblemsInput,
} from "./account-problems.ts";
import type {
  AccountStatusEntry,
  AccountStatusSnapshot,
  AdPlatform,
  BudgetLimitedCampaign,
  ProblemAd,
} from "../integrations/account-status.ts";

// Fictional accounts, campaigns and ads only.
const TODAY = "2026-12-30";
const NOW = Date.parse("2026-12-30T09:00:00Z");
const CHECKED = "2026-12-30T08:40:00.000Z";

const JARGON = /act_|\d{6,}|DISAPPROVED|BUDGET_CONSTRAINED|account_status|policy|impression share|CPC|CTR|ROAS/i;
const SALES_WORDS = /sprzeda|zakup|zamówie|koszyk|przych|roas|konwersj/i;

function entry(over: Partial<AccountStatusEntry> = {}): AccountStatusEntry {
  return {
    accountId: "act_1001",
    name: "Drzwi Lipa PL",
    checkedAt: CHECKED,
    state: "active",
    statusDetail: "account_status 1 (ACTIVE)",
    stateSince: null,
    ads: [],
    adsMore: 0,
    budget: [],
    lastSpendDay: "2026-12-29",
    ...over,
  };
}

function snap(platform: AdPlatform, entries: AccountStatusEntry[], since: AccountStatusSnapshot["since"] = {}): AccountStatusSnapshot {
  return {
    v: 1,
    platform,
    updatedAt: CHECKED,
    accounts: Object.fromEntries(entries.map((e) => [e.accountId, e])),
    since,
  };
}

function ad(over: Partial<ProblemAd> = {}): ProblemAd {
  return {
    adId: "120200000000000101",
    adName: "Lipa | wideo 15 s",
    campaignId: "120200000000000001",
    campaignName: "Lipa | Ruch",
    kind: "disapproved",
    status: "DISAPPROVED",
    reasons: ["Misleading Claims"],
    updatedAt: "2026-11-01T10:00:00+0000",
    ...over,
  };
}

function budget(over: Partial<BudgetLimitedCampaign> = {}): BudgetLimitedCampaign {
  return {
    campaignId: "21000000001",
    campaignName: "Search | Drzwi zewnętrzne",
    channel: "SEARCH",
    primaryStatus: "LIMITED",
    clicks: 700,
    costMicros: 350_000_000,
    impressionShare: 0.5,
    budgetLostShare: 0.25,
    lostClicksPerDay: 50,
    ...over,
  };
}

function run(
  snapshots: AccountProblemsInput["snapshots"],
  spend: Array<[string, number, number]> = []
) {
  return accountProblemAlerts({
    today: TODAY,
    nowMs: NOW,
    snapshots,
    campaignSpend: new Map(spend.map(([k, d7, d30]) => [k, { d7, d30 }])),
  });
}

function assertClientCopy(a: { title: string; description: string; why: string; action: string }) {
  for (const text of [a.title, a.description, a.why, a.action]) {
    assert.doesNotMatch(text, JARGON, text);
    assert.doesNotMatch(text, SALES_WORDS, text);
  }
}

describe("helpers", () => {
  test("plural", () => {
    assert.equal(plural(1, "reklamę", "reklamy", "reklam"), "reklamę");
    assert.equal(plural(3, "reklamę", "reklamy", "reklam"), "reklamy");
    assert.equal(plural(5, "reklamę", "reklamy", "reklam"), "reklam");
    assert.equal(plural(12, "reklamę", "reklamy", "reklam"), "reklam");
    assert.equal(plural(22, "reklamę", "reklamy", "reklam"), "reklamy");
  });
  test("since label", () => {
    assert.equal(sinceLabel(TODAY, TODAY), "od dziś");
    assert.equal(sinceLabel("2026-12-29", TODAY), "od wczoraj");
    assert.equal(sinceLabel("2026-12-03", TODAY), "od 3.12");
  });
  test("round clicks", () => {
    assert.equal(roundClicks(7.4), 7);
    assert.equal(roundClicks(12.4), 12);
    assert.equal(roundClicks(37), 35);
    assert.equal(roundClicks(143), 140);
  });
  test("campaign spend over 7 and 30 full days", () => {
    const m = campaignSpendFromRows(
      [
        { provider: "meta_ads", campaign_id: "c1", date: "2026-12-29", spend_minor_units: 1000 },
        { provider: "meta_ads", campaign_id: "c1", date: "2026-12-10", spend_minor_units: "500" },
        { provider: "meta_ads", campaign_id: "c1", date: TODAY, spend_minor_units: 999 }, // today: partial, out
        { provider: "meta_ads", campaign_id: "c1", date: "2026-11-01", spend_minor_units: 999 }, // > 30 days
        { provider: "google_ads", campaign_id: "c1", date: "2026-12-28", spend_minor_units: 0 },
      ],
      TODAY
    );
    assert.deepEqual(m.get("meta_ads|c1"), { d7: 1000, d30: 1500 });
    assert.equal(m.has("google_ads|c1"), false);
  });
});

describe("accounts", () => {
  test("a failed payment on an account that spent yesterday is Pilne", () => {
    const [a, ...rest] = run([
      snap("meta_ads", [
        entry({ state: "payment_failed", statusDetail: "account_status 3 (UNSETTLED)", stateSince: "2026-12-28" }),
      ]),
    ]);
    assert.equal(rest.length, 0);
    assert.equal(a.id, "acct-meta_ads-act_1001-payment_failed");
    assert.equal(a.severity, "critical");
    assert.equal(a.title, "Nieopłacone saldo za reklamy");
    assert.equal(a.description, "Meta wstrzymała reklamy z konta „Drzwi Lipa PL”, bo nie udało się pobrać płatności.");
    assert.match(a.action, /karta/);
    assert.equal(a.scopeLabel, "Konto „Drzwi Lipa PL” · Meta");
    assert.equal(a.since, "2026-12-28");
    assert.equal(a.sinceLabel, "od 28.12");
    assertClientCopy(a);
    // The agency gets the ids and codes.
    assert.match(a.agencyNote, /act_1001/);
    assert.match(a.agencyNote, /UNSETTLED/);
  });

  test("grace period: ads still run, soon they stop", () => {
    const [a] = run([snap("meta_ads", [entry({ state: "payment_failed", statusDetail: "account_status 9 (IN_GRACE_PERIOD)" })])]);
    assert.equal(a.title, "Płatność za reklamy nie przeszła");
    assert.match(a.description, /jeszcze działają/);
    assert.equal(a.severity, "critical");
  });

  test("blocked for payment risk", () => {
    const [a] = run([
      snap("meta_ads", [
        entry({ state: "payment_failed", statusDetail: "account_status 2 (DISABLED), disable_reason 3 (RISK_PAYMENT)" }),
      ]),
    ]);
    assert.equal(a.title, "Meta zablokowała konto z powodu płatności");
  });

  test("a blocked Meta account and a suspended Google one are Pilne", () => {
    const alerts = run([
      snap("meta_ads", [entry({ state: "disabled", statusDetail: "account_status 2 (DISABLED), disable_reason 1 (ADS_INTEGRITY_POLICY)" })]),
      snap("google_ads", [entry({ accountId: "1234567890", name: "Lipa Google", state: "disabled", statusDetail: "customer.status SUSPENDED" })]),
    ]);
    assert.deepEqual(alerts.map((a) => [a.title, a.severity]), [
      ["Meta zablokowała konto reklamowe", "critical"],
      ["Google zawiesił konto reklamowe", "critical"],
    ]);
    for (const a of alerts) assertClientCopy(a);
  });

  test("risk review", () => {
    const [a] = run([snap("meta_ads", [entry({ state: "review", statusDetail: "account_status 7 (PENDING_RISK_REVIEW)" })])]);
    assert.equal(a.title, "Meta wstrzymała konto do weryfikacji");
    assert.equal(a.severity, "critical");
  });

  test("settlement pending and a closed account are Informacja", () => {
    const alerts = run([
      snap("meta_ads", [
        entry({ state: "payment_pending", statusDetail: "account_status 8 (PENDING_SETTLEMENT)" }),
        entry({ accountId: "act_1002", name: "Stare konto", state: "closed", statusDetail: "account_status 101 (CLOSED)" }),
      ]),
    ]);
    assert.deepEqual(alerts.map((a) => a.severity), ["medium", "medium"]);
    assert.equal(alerts[1].title, "Konto reklamowe zamknięte");
  });

  test("an account that hasn't spent for a month is history", () => {
    assert.deepEqual(run([snap("meta_ads", [entry({ state: "disabled", lastSpendDay: "2026-11-20" })])]), []);
    assert.deepEqual(run([snap("meta_ads", [entry({ state: "disabled", lastSpendDay: null })])]), []);
    assert.equal(run([snap("meta_ads", [entry({ state: "disabled", lastSpendDay: addDaysIso(TODAY, -30) })])]).length, 1);
  });

  test("a stale check says nothing", () => {
    const old = new Date(NOW - STALE_MS - 60_000).toISOString();
    assert.deepEqual(run([snap("meta_ads", [entry({ state: "disabled", checkedAt: old })])]), []);
  });

  test("no name: no quotes, no id", () => {
    const [a] = run([snap("meta_ads", [entry({ name: null, state: "disabled" })])]);
    assert.equal(a.description, "Reklamy z tego konta się nie wyświetlają.");
    assert.equal(a.scopeLabel, "Konto reklamowe · Meta");
  });
});

describe("rejected ads", () => {
  test("rejected ads in a campaign that spent this week: Ważne, one campaign card", () => {
    const alerts = run(
      [snap("meta_ads", [entry({ ads: [ad(), ad({ adId: "120200000000000102", adName: "Lipa | karuzela" })] })], { ads: "2026-12-27" })],
      [["meta_ads|120200000000000001", 40_000, 90_000]]
    );
    assert.equal(alerts.length, 1);
    const [a] = alerts;
    assert.equal(a.id, "ads-meta_ads");
    assert.equal(a.severity, "high");
    assert.equal(a.scope, "campaign");
    assert.equal(a.scopeLabel, "Lipa | Ruch · Meta");
    assert.equal(a.title, "Meta odrzuciła 2 reklamy");
    assert.equal(a.description, "Odrzucone reklamy się nie wyświetlają, a kampania wciąż działa i traci przez to zasięg.");
    assert.equal(a.sinceLabel, "od 27.12");
    assertClientCopy(a);
    assert.match(a.agencyNote, /120200000000000101/);
    assert.match(a.agencyNote, /Misleading Claims/);
  });

  test("rejected ads whose campaigns aren't spending: Informacja", () => {
    const [a] = run([snap("meta_ads", [entry({ ads: [ad()] })])], [["meta_ads|120200000000000001", 0, 5_000]]);
    assert.equal(a.severity, "medium");
    assert.equal(a.title, "Meta odrzuciła 1 reklamę");
    assert.equal(a.description, "Odrzucona reklama się nie wyświetla.");
  });

  test("Meta: rejected ads of long-dead campaigns are ignored, a fresh rejection is not", () => {
    assert.deepEqual(run([snap("meta_ads", [entry({ ads: [ad()] })])]), []);
    const [a] = run([snap("meta_ads", [entry({ ads: [ad({ updatedAt: "2026-12-29T08:00:00+0000" })] })])]);
    assert.equal(a.severity, "medium");
  });

  test("Meta: an old, ignored rejection doesn't lend its day to a new one", () => {
    // since.ads was set on 5.11 by an ad of a campaign that has long
    // stopped (still listed, ignored here); a new ad was rejected on 29.12
    // (Warsaw: 00:30) in a campaign that spends. The card - and the
    // e-mail dedupe keyed on its day - must start at the new rejection.
    const [a] = run(
      [
        snap(
          "meta_ads",
          [
            entry({
              ads: [
                ad({ adId: "old1", campaignId: "dead", campaignName: "Lipa | Lato", updatedAt: "2026-11-05T10:00:00+0000" }),
                ad({ adId: "new1", updatedAt: "2026-12-28T23:30:00+0000" }),
              ],
            }),
          ],
          { ads: "2026-11-05" }
        ),
      ],
      [["meta_ads|120200000000000001", 40_000, 90_000]]
    );
    assert.equal(a.title, "Meta odrzuciła 1 reklamę");
    assert.equal(a.since, "2026-12-29");
    assert.equal(a.sinceLabel, "od wczoraj");
  });

  test("a rejection that keeps counting keeps its first day", () => {
    const [a] = run(
      [snap("meta_ads", [entry({ ads: [ad({ updatedAt: "2026-12-01T10:00:00+0000" })] })], { ads: "2026-12-03" })],
      [["meta_ads|120200000000000001", 40_000, 90_000]]
    );
    assert.equal(a.since, "2026-12-03");
    // Google gives no update time: the stored day stands.
    const [g] = run(
      [snap("google_ads", [entry({ accountId: "1234567890", ads: [ad({ updatedAt: null })] })], { ads: "2026-11-05" })]
    );
    assert.equal(g.since, "2026-11-05");
  });

  test("Google: enabled ads only by the query, so no spend needed to count", () => {
    const [a] = run([
      snap("google_ads", [
        entry({
          accountId: "1234567890",
          ads: [ad({ adId: "700000000001", campaignId: "21000000001", campaignName: "Search | Drzwi", status: "DISAPPROVED", reasons: ["DESTINATION_NOT_WORKING"], updatedAt: null })],
        }),
      ]),
    ]);
    assert.equal(a.title, "Google odrzucił 1 reklamę");
    assert.match(a.action, /zasadami Google/);
  });

  test("several campaigns: named in the description, most spend first", () => {
    const [a] = run(
      [
        snap("meta_ads", [
          entry({
            ads: [
              ad({ adId: "a1", campaignId: "c1", campaignName: "Kampania mała" }),
              ad({ adId: "a2", campaignId: "c2", campaignName: "Kampania duża" }),
              ad({ adId: "a3", campaignId: "c3", campaignName: "Kampania średnia", kind: "limited", status: "WITH_ISSUES" }),
            ],
          }),
        ]),
      ],
      [
        ["meta_ads|c1", 1_000, 1_000],
        ["meta_ads|c2", 90_000, 90_000],
        ["meta_ads|c3", 5_000, 5_000],
      ]
    );
    assert.equal(a.scope, "client");
    assert.equal(a.scopeLabel, "3 kampanie · Meta");
    assert.equal(a.title, "Meta odrzuciła 2 reklamy");
    assert.equal(
      a.description,
      "Odrzucone reklamy się nie wyświetlają, a część kampanii wciąż działa i traci przez to zasięg. Do tego 1 reklama wyświetla się z ograniczeniami. Dotyczy kampanii „Kampania duża”, „Kampania średnia” i 1 innej."
    );
  });

  test("only ads with limits: Informacja", () => {
    const [a] = run(
      [snap("google_ads", [entry({ accountId: "1234567890", ads: [ad({ kind: "limited", status: "APPROVED_LIMITED", reasons: ["TRADEMARKS_IN_AD_TEXT"] })] })])],
      [["google_ads|120200000000000001", 50_000, 50_000]]
    );
    assert.equal(a.severity, "medium");
    assert.equal(a.title, "1 reklama wyświetla się z ograniczeniami");
    assert.equal(a.description, "Google pokazuje ją tylko części osób albo nie we wszystkich miejscach.");
  });

  test("a blocked account's ads are covered by the account card", () => {
    const alerts = run([snap("meta_ads", [entry({ state: "disabled", ads: [ad({ updatedAt: "2026-12-29T08:00:00+0000" })] })])]);
    assert.deepEqual(alerts.map((a) => a.kind), ["account"]);
  });

  test("the agency list is capped with a count of the rest", () => {
    const ads = Array.from({ length: 8 }, (_, i) => ad({ adId: `a${i}` }));
    const [a] = run([snap("meta_ads", [entry({ ads, adsMore: 4 })])], [["meta_ads|120200000000000001", 1, 1]]);
    assert.match(a.agencyNote, /i 6 więcej\.$/);
  });
});

describe("budget-limited campaigns", () => {
  test("one campaign with an estimate: \"tracisz ok. X kliknięć dziennie\", Ważne", () => {
    const [a] = run([snap("google_ads", [entry({ accountId: "1234567890", budget: [budget()] })], { budget: "2026-12-30" })]);
    assert.equal(a.id, "budget-google_ads");
    assert.equal(a.severity, "high");
    assert.equal(a.scope, "campaign");
    assert.equal(a.scopeLabel, "Search | Drzwi zewnętrzne · Google");
    assert.equal(a.title, "Za mały budżet: tracisz ok. 50 kliknięć dziennie");
    assert.equal(
      a.description,
      "Dzienny budżet kończy się, zanim reklama dotrze do wszystkich zainteresowanych: kampania traci ok. 25% wyświetleń w wyszukiwarce."
    );
    assert.equal(a.sinceLabel, "od dziś");
    assert.match(a.action, /uzgodnimy/);
    assertClientCopy(a);
    assert.match(a.agencyNote, /BUDGET_CONSTRAINED/);
    assert.match(a.agencyNote, /21000000001/);
    assert.match(a.agencyNote, /utracony udział w wyświetleniach \(budżet\) 25%/);
  });

  test("no shares (Performance Max): limited, no number, still Ważne", () => {
    const [a] = run([
      snap("google_ads", [
        entry({ budget: [budget({ channel: "PERFORMANCE_MAX", impressionShare: null, budgetLostShare: null, lostClicksPerDay: null })] }),
      ]),
    ]);
    assert.equal(a.title, "Budżet ogranicza kampanię");
    assert.equal(a.severity, "high");
    assert.match(a.description, /Google ocenia/);
  });

  test("a small loss is Informacja", () => {
    const [a] = run([snap("google_ads", [entry({ budget: [budget({ budgetLostShare: 0.04, lostClicksPerDay: 0.6 })] })])]);
    assert.equal(a.severity, "medium");
    // Under one click a day: no number.
    assert.equal(a.title, "Budżet ogranicza kampanię");
  });

  test("several campaigns: the total and the biggest losers", () => {
    const [a] = run([
      snap("google_ads", [
        entry({
          budget: [
            budget({ campaignId: "1", campaignName: "Search | Drzwi", lostClicksPerDay: 41.2 }),
            budget({ campaignId: "2", campaignName: "Search | Okna", lostClicksPerDay: 12.4 }),
            budget({ campaignId: "3", campaignName: "PMax", lostClicksPerDay: null, budgetLostShare: null, impressionShare: null }),
          ],
        }),
      ]),
    ]);
    assert.equal(a.scopeLabel, "3 kampanie · Google");
    assert.equal(a.title, "Za mały budżet: tracisz ok. 55 kliknięć dziennie");
    assert.equal(
      a.description,
      "Dzienne budżety kończą się, zanim reklamy dotrą do wszystkich zainteresowanych. Najwięcej traci „Search | Drzwi” (ok. 40 kliknięć dziennie), dalej „Search | Okna” (ok. 12)."
    );
  });

  test("several campaigns without shares: counted in the title", () => {
    const none = { lostClicksPerDay: null, budgetLostShare: null, impressionShare: null };
    const [a] = run([
      snap("google_ads", [entry({ budget: [budget({ campaignId: "1", campaignName: "PMax A", ...none }), budget({ campaignId: "2", campaignName: "PMax B", ...none })] })]),
    ]);
    assert.equal(a.title, "Budżet ogranicza 2 kampanie");
    assert.equal(a.description, "Dzienne budżety kończą się, zanim reklamy dotrą do wszystkich zainteresowanych. Dotyczy kampanii „PMax A” i „PMax B”.");
  });

  test("an account that stopped has no budget card", () => {
    const alerts = run([snap("google_ads", [entry({ state: "disabled", budget: [budget()] })])]);
    assert.deepEqual(alerts.map((a) => a.kind), ["account"]);
  });
});

test("nothing wrong, nothing to say", () => {
  assert.deepEqual(run([snap("meta_ads", [entry()]), snap("google_ads", [entry()]), null, undefined]), []);
});

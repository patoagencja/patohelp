import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { buildBurnoutAlert, findBurnouts } from "../alerts/burnout.ts";
import { buildCostAlert, findCostSpikes, type CampaignSeries } from "../alerts/cost-spikes.ts";
import { analyzeBudgetWaste, campaignUnits, isBrandCampaign, isNonClickObjective, type CampaignLike } from "../budget-waste/analyze.ts";
import { diagnoseDrop, type DiagnoseInput } from "../diagnose/drop.ts";
import { assessTracking } from "../tracking-audit/assess.ts";
import { alertSnapshot, buildRecap } from "../visits/recap.ts";
import { auditEn, burnoutCopyEn, costCopyEn, dropEn, recapEn, visitWhenEn, wasteEn } from "./english.ts";
import {
  addDays,
  alertsAtVisit,
  CLOSED_SINCE_VISIT,
  storyAdsets,
  storyAuditInput,
  storyDiagnoseInput,
  storyRecapInput,
  withDemoStory,
} from "./story.ts";
import type { DemoAds, DemoDay, DemoSource } from "./source.ts";

// A small made-up shop as a DemoSource (the real ones live in source.ts,
// which can't run under type stripping): two platforms, a brand campaign,
// a weekly rhythm, seeded noise, today a partial day.

function rng(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let s = h >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Camp = { id: string; provider: "meta_ads" | "google_ads"; type: "PMAX" | "SEARCH" | "SHOPPING" | "PROSPECTING" | "RETARGETING" | "CATALOG"; namePl: string; nameEn: string; spend: number; cpc: number; ctr: number; cvr: number };
const CAMPS: Camp[] = [
  { id: "g1", provider: "google_ads", type: "PMAX", namePl: "PL | PMAX | Telewizory", nameEn: "PL | PMAX | TVs", spend: 160_000, cpc: 230, ctr: 0.022, cvr: 0.013 },
  { id: "g2", provider: "google_ads", type: "PMAX", namePl: "PL | PMAX | Duże AGD", nameEn: "PL | PMAX | Large appliances", spend: 110_000, cpc: 250, ctr: 0.02, cvr: 0.011 },
  { id: "g3", provider: "google_ads", type: "SEARCH", namePl: "PL | Search | Marka", nameEn: "PL | Search | Brand", spend: 45_000, cpc: 70, ctr: 0.09, cvr: 0.03 },
  { id: "g4", provider: "google_ads", type: "SHOPPING", namePl: "PL | Shopping | Cały katalog", nameEn: "PL | Shopping | Full catalogue", spend: 70_000, cpc: 200, ctr: 0.018, cvr: 0.012 },
  { id: "m1", provider: "meta_ads", type: "PROSPECTING", namePl: "PL | Prospecting | Promocje sezonu", nameEn: "PL | Prospecting | Season deals", spend: 95_000, cpc: 140, ctr: 0.012, cvr: 0.0095 },
  { id: "m2", provider: "meta_ads", type: "RETARGETING", namePl: "PL | Remarketing | Koszyk 14 dni", nameEn: "PL | Remarketing | Cart 14 days", spend: 45_000, cpc: 190, ctr: 0.02, cvr: 0.024 },
  { id: "m3", provider: "meta_ads", type: "CATALOG", namePl: "PL | Katalog | Wszystkie produkty", nameEn: "PL | Catalogue | All products", spend: 55_000, cpc: 150, ctr: 0.015, cvr: 0.016 },
];
const WEEK = [1.02, 1.08, 1.05, 1.02, 1.0, 0.95, 0.88];
const PARTIAL = 0.42;

function fakeSource(today: string): DemoSource {
  const full = (id: string, date: string): DemoAds => {
    const c = CAMPS.find((x) => x.id === id)!;
    const r = rng(`${id}:${date}`);
    const w = WEEK[new Date(`${date}T12:00:00Z`).getUTCDay()];
    const spend = Math.round(c.spend * Math.sqrt(w) * (0.92 + r() * 0.16));
    const clicks = Math.round((spend / c.cpc) * (0.95 + r() * 0.1));
    const impressions = Math.round((clicks / c.ctr) * (0.95 + r() * 0.1));
    const conversions = Math.round(clicks * c.cvr * (0.8 + r() * 0.4));
    return { spend, clicks, impressions, conversions };
  };
  const cut = (a: DemoAds): DemoAds => ({
    spend: Math.round(a.spend * PARTIAL),
    clicks: Math.round(a.clicks * PARTIAL),
    impressions: Math.round(a.impressions * PARTIAL),
    conversions: Math.round(a.conversions * PARTIAL),
  });
  const camp = (id: string, date: string) => (date > today ? undefined : date === today ? cut(full(id, date)) : full(id, date));
  const build = (date: string, partial: boolean): DemoDay | undefined => {
    if (date > today) return undefined;
    const sum = (provider: string) =>
      CAMPS.filter((c) => c.provider === provider).reduce(
        (t, c) => {
          const a = partial ? camp(c.id, date)! : full(c.id, date);
          return { spend: t.spend + a.spend, clicks: t.clicks + a.clicks, impressions: t.impressions + a.impressions, conversions: t.conversions + a.conversions };
        },
        { spend: 0, clicks: 0, impressions: 0, conversions: 0 }
      );
    const meta = sum("meta_ads");
    const google = sum("google_ads");
    const r = rng(`site:${date}`);
    const w = WEEK[new Date(`${date}T12:00:00Z`).getUTCDay()];
    const k = partial && date === today ? PARTIAL : 1;
    const orders = Math.round(42 * w * (0.9 + r() * 0.2) * k);
    const sessions = Math.round(orders / (0.0095 * (0.94 + r() * 0.12)));
    return {
      date,
      meta,
      google,
      spend: meta.spend + google.spend,
      clicks: meta.clicks + google.clicks,
      impressions: meta.impressions + google.impressions,
      conversions: meta.conversions + google.conversions,
      sessions,
      orders,
      revenue: Math.round(orders * 88_000 * (0.95 + r() * 0.1)),
      hasSales: true,
      hasSite: true,
      engagementRate: 0.6,
      newUsers: Math.round(sessions * 0.55),
      returningUsers: Math.round(sessions * 0.24),
    };
  };
  return {
    kind: "synthetic",
    today,
    campaigns: CAMPS.map(({ id, provider, type, namePl, nameEn }) => ({ id, provider, type, market: "PL", namePl, nameEn })),
    day: (date) => build(date, true),
    fullDay: (date) => build(date, false),
    campaignDay: camp,
    campaignStart: addDays(today, -120),
    dataStart: addDays(today, -120),
    channels: [
      { channel: "google_ads", sessionsShare: 0.34, revenueShare: 0.37, ordersShare: 0.36 },
      { channel: "meta", sessionsShare: 0.2, revenueShare: 0.12, ordersShare: 0.13 },
      { channel: "organic_search", sessionsShare: 0.3, revenueShare: 0.33, ordersShare: 0.33 },
      { channel: "direct", sessionsShare: 0.16, revenueShare: 0.18, ordersShare: 0.18 },
    ],
    devices: [{ device: "mobile", share: 1 }],
    countries: [{ country: "PL", revenueShare: 1, ordersShare: 1 }],
    products: [],
    productsCoverage: 1,
    pages: [],
  } as DemoSource;
}

const comparable = (name: string) => !isBrandCampaign(name) && !isNonClickObjective(name);
const TODAY = "2027-03-18"; // a Thursday
const YESTERDAY = addDays(TODAY, -1);

function costInput(src: DemoSource): CampaignSeries[] {
  return src.campaigns.map((c) => {
    const days: CampaignSeries["days"] = {};
    for (let d = addDays(src.today, -36); d < src.today; d = addDays(d, 1)) {
      const a = src.campaignDay(c.id, d);
      if (a) (days as Record<string, unknown>)[d] = { spend: a.spend, clicks: a.clicks, impressions: a.impressions };
    }
    return { campaignId: c.id, name: c.namePl, provider: c.provider, days };
  });
}

/** The Reklamy table's rows over the demo's 30 days, as demoDashboardData sums them. */
function campaignRows(src: DemoSource, lang: "pl" | "en"): CampaignLike[] {
  return src.campaigns.map((c) => {
    let spend = 0;
    let clicks = 0;
    let impressions = 0;
    let conversions = 0;
    const spark: number[] = [];
    for (let d = addDays(src.today, -29); d <= src.today; d = addDays(d, 1)) {
      const a = src.campaignDay(c.id, d);
      if (d >= addDays(src.today, -6)) spark.push(a?.spend ?? 0);
      if (!a) continue;
      spend += a.spend;
      clicks += a.clicks;
      impressions += a.impressions;
      conversions += a.conversions;
    }
    return { campaignId: c.id, provider: c.provider, name: lang === "en" ? c.nameEn : c.namePl, spendMinorUnits: spend, clicks, impressions, conversions, status: "active", spark };
  });
}

function waste(src: DemoSource, lang: "pl" | "en" = "pl") {
  const rows = campaignRows(src, lang);
  return analyzeBudgetWaste({
    kind: "ecommerce",
    totalSpend: rows.reduce((s, r) => s + r.spendMinorUnits, 0),
    campaigns: campaignUnits(rows, { endIsToday: true }),
    adsets: [],
    current: true,
  });
}

/** Polish letters left in an English text ("zł" is the currency, kept on purpose). */
const polish = (s: string) => /[ąćęłńóśźż]/i.test(s.replace(/zł/g, ""));

describe("withDemoStory", () => {
  const base = fakeSource(TODAY);
  const src = withDemoStory(base, { comparable });
  const story = src.story!;

  test("plans every event on the expected campaigns", () => {
    assert.equal(story.costSpike?.campaignId, "g1");
    assert.deepEqual(story.costSpike?.dates, [addDays(YESTERDAY, -2), addDays(YESTERDAY, -1), YESTERDAY]);
    assert.equal(story.burnout?.campaignId, "m1");
    assert.equal(story.waste?.campaignId, "m1");
    assert.ok(story.waste!.factor < 1, "m1 made dearer");
    assert.equal(story.outage?.date, YESTERDAY);
    assert.equal(story.outage?.key, "sales");
    assert.equal(story.visit.date, addDays(TODAY, -3));
  });

  test("is deterministic", () => {
    const again = withDemoStory(fakeSource(TODAY), { comparable });
    assert.deepEqual(again.story, story);
    assert.deepEqual(again.day(YESTERDAY), src.day(YESTERDAY));
  });

  test("keeps each day's provider totals the sums of its campaigns", () => {
    for (let d = addDays(TODAY, -40); d <= TODAY; d = addDays(d, 1)) {
      const day = src.day(d)!;
      for (const provider of ["meta_ads", "google_ads"] as const) {
        const t = src.campaigns
          .filter((c) => c.provider === provider)
          .reduce((a, c) => {
            const x = src.campaignDay(c.id, d)!;
            return { spend: a.spend + x.spend, clicks: a.clicks + x.clicks, impressions: a.impressions + x.impressions, conversions: a.conversions + x.conversions };
          }, { spend: 0, clicks: 0, impressions: 0, conversions: 0 });
        assert.deepEqual(provider === "meta_ads" ? day.meta : day.google, t, `${provider} on ${d}`);
      }
      assert.equal(day.spend, day.meta.spend + day.google.spend);
      assert.equal(day.clicks, day.meta.clicks + day.google.clicks);
    }
  });

  test("never touches today, and moves conversions only within a platform", () => {
    assert.deepEqual(src.day(TODAY), base.day(TODAY));
    for (const c of src.campaigns) assert.deepEqual(src.campaignDay(c.id, TODAY), base.campaignDay(c.id, TODAY));
    const d = addDays(TODAY, -20);
    assert.equal(src.day(d)!.meta.conversions, base.day(d)!.meta.conversions);
    assert.ok(src.campaignDay("m1", d)!.conversions < base.campaignDay("m1", d)!.conversions);
  });

  test("leaves a source without campaigns or sales alone", () => {
    const empty = { ...fakeSource(TODAY), campaigns: [], campaignDay: () => undefined, day: () => undefined, fullDay: () => undefined } as DemoSource;
    const out = withDemoStory(empty, { comparable });
    assert.equal(out.story?.costSpike, null);
    assert.equal(out.story?.burnout, null);
    assert.equal(out.story?.waste, null);
    assert.equal(out.story?.outage, null);
  });
});

describe("the real detectors on the demo's story", () => {
  for (const today of [TODAY, "2027-06-07", "2027-10-02"]) {
    const src = withDemoStory(fakeSource(today), { comparable });
    const yesterday = addDays(today, -1);

    test(`${today}: one cost spike - the Google campaign, 3 days, pricier auctions`, () => {
      const spikes = findCostSpikes({ today, campaigns: costInput(src) });
      assert.equal(spikes.length, 1);
      const s = spikes[0];
      assert.equal(s.campaignId, "g1");
      assert.equal(s.metric, "cpc");
      assert.equal(s.days, 3);
      assert.equal(s.end, yesterday);
      assert.equal(s.hint, "auction");
      assert.ok(s.change >= 0.45 && s.change <= 0.8, `change ${s.change}`);
      assert.equal(buildCostAlert(s).severity, "high");
    });

    test(`${today}: one burned-out creative - the main ad set, 5 days`, () => {
      const hits = findBurnouts({ today, adsets: storyAdsets(src) });
      assert.equal(hits.length, 1);
      const b = hits[0];
      assert.equal(b.adsetId, src.story!.burnout!.adsets[0].id);
      assert.equal(b.days, 5);
      assert.equal(b.end, yesterday);
      assert.ok(b.ctrChange <= -0.3, `ctr ${b.ctrChange}`);
      assert.equal(buildBurnoutAlert(b).severity, "high");
      assert.match(buildBurnoutAlert(b).title, /Lookalike 3% – kupujący/);
    });

    test(`${today}: "Dlaczego spadło?" - yesterday's sales, most likely the site was down`, () => {
      const d = diagnoseDrop(storyDiagnoseInput(src));
      assert.ok(d, "a drop");
      assert.equal(d.key, "sales");
      assert.equal(d.window, "yesterday");
      assert.ok(d.change <= -0.35, `change ${d.change}`);
      assert.equal(d.likely?.id, "tracking");
      assert.equal(d.likely?.tracking, "site");
      assert.ok((d.likely?.score ?? 0) >= 0.8);
      assert.deepEqual(d.also, []);
      assert.match(d.likely!.evidence, /strona nie odpowiadała/);
      // The ads ran as usual: spend is among what was checked.
      assert.ok(d.ruledOut.some((r) => r.startsWith("wydatki na reklamy")));
    });

    test(`${today}: "Gdzie przepalamy budżet" - the prospecting campaign, with a move`, () => {
      const r = waste(src);
      assert.equal(r.status, "found");
      const e = r.entries.find((x) => x.key === "campaign:meta_ads:m1");
      assert.ok(e, "m1 listed");
      assert.ok((e.ratio ?? 0) >= 1.5);
      assert.ok(e.move, "a move");
      assert.equal(e.move.toId, "m2");
      assert.ok(e.move.dailyAmount >= 1_000);
    });
  }

  test("the tracking audit: two things to fix, GA4 misses about a sixth of the orders", () => {
    const src = withDemoStory(fakeSource(TODAY), { comparable });
    const a = assessTracking(storyAuditInput(src));
    assert.equal(a.headline, "2 rzeczy do poprawy");
    const status = Object.fromEntries(a.checks.map((c) => [c.id, c.status]));
    assert.deepEqual(status, {
      "ga4-tag": "ok",
      "meta-pixel": "ok",
      consent: "warn",
      "ga4-sessions": "ok",
      "ga4-key-events": "ok",
      "ga4-purchases": "warn",
      "meta-purchases": "ok",
      "google-conversions": "ok",
    });
    assert.ok(a.estimate && a.estimate.ga4MissingShare! > 0.1 && a.estimate.ga4MissingShare! < 0.25);
    assert.equal(a.website.url, "https://www.mediaspec.example");
    // Run before yesterday's outage.
    assert.equal(a.window.to, addDays(TODAY, -2));
  });

  test("the recap: three days ago, orders and sales, new and closed alerts", () => {
    const src = withDemoStory(fakeSource(TODAY), { comparable });
    const alerts = [
      { id: "demo-flow-checkout", title: "Koszyk", intraday: { since: "x", label: "y" } },
      { id: `burnout-x-${addDays(TODAY, -5)}`, title: "Kreacja", streak: { start: addDays(TODAY, -5) } },
      { id: `cost-cpc-g1-${addDays(TODAY, -3)}`, title: "CPC", streak: { start: addDays(TODAY, -3) } },
    ];
    const seen = alertsAtVisit(src, alerts);
    assert.deepEqual(seen, [alerts[1].id, CLOSED_SINCE_VISIT]);
    const recap = buildRecap(
      storyRecapInput(src, { nowMs: Date.parse(`${TODAY}T12:00:00Z`), records: [], snapshot: alertSnapshot(seen), alerts })
    );
    assert.ok(recap);
    assert.equal(recap.from, addDays(TODAY, -3));
    assert.equal(recap.when, "w poniedziałek");
    assert.match(recap.facts[0].label, /^zamówie/);
    assert.equal(recap.facts[1].label, "sprzedaży");
    assert.deepEqual(recap.alerts.map((a) => a.text), ["2 nowe alerty", "1 zamknięty"]);
    assert.equal(recap.target, "alerts");
  });
});

describe("the demo's English", () => {
  const src = withDemoStory(fakeSource(TODAY), { comparable });

  test("alert cards", () => {
    const spike = findCostSpikes({ today: TODAY, campaigns: costInput(src) })[0];
    const cost = costCopyEn(spike);
    assert.match(cost.title, /^For 3 days a click in this campaign has cost \d+% more than usual on Mondays, Tuesdays and Wednesdays$/);
    assert.match(cost.action, /competition in the auctions/);
    const b = findBurnouts({ today: TODAY, adsets: storyAdsets(src) })[0];
    const burn = burnoutCopyEn(b, "Lookalike 3% – buyers");
    assert.equal(burn.title, "Time for a new creative in the ad set \u201cLookalike 3% – buyers\u201d");
    for (const s of [...Object.values(cost), ...Object.values(burn)]) assert.ok(!polish(s), s);
  });

  test('"Dlaczego spadło?"', () => {
    const d = dropEn(diagnoseDrop(storyDiagnoseInput(src, "en"))!);
    assert.match(d.headline, /^Yesterday sales were \d+% lower than usual on Wednesdays$/);
    assert.match(d.numbers, / in sales, usually about .+ on Wednesdays$/);
    assert.equal(d.likely?.title, "The website was down");
    assert.match(d.likely!.evidence, /^For \d+ h( \d+ min)? \(\d\d\.\d\d, \d\d:\d\d–\d\d:\d\d\) the website didn't respond/);
    assert.ok(d.ruledOut.length >= 4);
    for (const s of [d.headline, d.numbers, d.windowLabel, d.method, d.likely!.title, d.likely!.short, d.likely!.evidence, d.likely!.action, ...d.ruledOut, ...d.unchecked]) {
      assert.ok(!polish(s), s);
    }
  });

  test('"Dlaczego spadło?" when ads stopped spending', () => {
    // Two campaigns stop yesterday: the spend cause with its campaign note.
    const days: DiagnoseInput["days"] = {};
    const campaigns: Record<string, { name: string; spend: Record<string, number> }> = {
      a: { name: "PL | PMAX | TVs", spend: {} },
      b: { name: "PL | Shopping | Full catalogue", spend: {} },
      c: { name: "PL | Prospecting | Season deals", spend: {} },
    };
    for (let d = addDays(TODAY, -35); d < TODAY; d = addDays(d, 1)) {
      const off = d === YESTERDAY;
      campaigns.a.spend[d] = off ? 0 : 300_000;
      campaigns.b.spend[d] = off ? 0 : 200_000;
      campaigns.c.spend[d] = 100_000;
      const spend = off ? 100_000 : 600_000;
      (days as Record<string, unknown>)[d] = { spend, impressions: spend * 0.4, clicks: spend / 200, sessions: off ? 2_000 : 4_000, orders: off ? 20 : 40, sales: off ? 1_800_000 : 3_600_000 };
    }
    const d = dropEn(diagnoseDrop({ today: TODAY, shop: true, days, campaigns, salesSource: "shop" })!);
    assert.equal(d.likely?.title, "Ads spent less");
    assert.match(d.likely!.evidence, /went to ads, usually about .+ on Wednesdays \(−83%\)\. The campaigns “PL \| PMAX \| TVs” and “PL \| Shopping \| Full catalogue” spent nothing/);
    assert.ok(!polish(d.likely!.evidence), d.likely!.evidence);
  });

  test('"Gdzie przepalamy budżet"', () => {
    const r = wasteEn(waste(src, "en"));
    assert.match(r.summary, /spent at a clearly pricier conversion than average/);
    const e = r.entries.find((x) => x.key === "campaign:meta_ads:m1")!;
    assert.match(e.fact, /^One conversion costs .+ here, and in the other Meta campaigns .+ on average \(\d+,\d× more\)\.$/);
    assert.match(e.move!.text, /^Move about .+ a day from “PL \| Prospecting \| Season deals” to “PL \| Remarketing \| Cart 14 days”/);
    for (const x of r.entries) for (const s of [x.fact, x.action, x.move?.text ?? ""]) assert.ok(!polish(s), s);
    assert.ok(!polish(r.summary));
  });

  test("the recap and the audit", () => {
    const recap = recapEn({
      from: "2027-03-15",
      to: TODAY,
      when: "w poniedziałek",
      facts: [{ value: "140", label: "zamówień" }, { value: "1 zł", label: "sprzedaży" }, { value: "1", label: "kliknięcie" }],
      record: { title: "Rekord sprzedaży", more: 0 },
      alerts: [{ text: "5 nowych alertów", tone: "bad" }, { text: "1 zamknięty", tone: "good" }],
      target: "alerts",
    });
    assert.equal(recap.when, "on Monday");
    assert.deepEqual(recap.facts.map((f) => f.label), ["orders", "in sales", "click"]);
    assert.deepEqual(recap.alerts.map((a) => a.text), ["5 new alerts", "1 closed"]);
    assert.equal(recap.record, null);
    assert.equal(visitWhenEn("przedwczoraj"), "the day before yesterday");
    assert.equal(visitWhenEn("24\u00a0grudnia 2026"), "on 24\u00a0December 2026");

    const a = auditEn(assessTracking(storyAuditInput(src)));
    assert.equal(a.headline, "2 things to fix");
    assert.match(a.subline, /^GA4 misses about \d+ of [\d\u00a0]+ orders \(\d+%\) - about [\d\u00a0]+ a month\.$/);
    for (const c of a.checks) for (const s of [c.title, c.summary, c.fix ?? "", c.detail ?? ""]) assert.ok(!polish(s), `${c.id}: ${s}`);
  });
});

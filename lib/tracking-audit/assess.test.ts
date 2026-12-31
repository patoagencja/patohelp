import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  addDays,
  assessTracking,
  cooldownLeftMin,
  estimateLeak,
  metaRowPurchases,
  plural,
  readStoredAudit,
  type AdsReading,
  type AuditCheck,
  type AuditInput,
  type CheckId,
} from "./assess.ts";
import { scanHtml, type TagScan } from "./detect.ts";

// Fictional shops, domains and IDs only (the repo is public).
const TODAY = "2026-12-31";
const WINDOW = { from: "2026-12-16", to: "2026-12-29" };

const FULL_HEAD = `
<script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST123456"></script>
<script>gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});gtag('config','G-TEST123456');</script>
<script>fbq('init','100000000000001');</script>
<script src="https://cdn-cookieyes.com/client_data/x/script.js"></script>`;
const html = (head: string) =>
  `<html><head>${head}</head><body><main>${"Opis sklepu przykładowego. ".repeat(20)}</main></body></html>`;
const scanOf = (head: string): TagScan => scanHtml(html(head));

/** Every day from..to with the same value. */
function perDay(from: string, to: string, value: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let d = from; d <= to; d = addDays(d, 1)) out[d] = value;
  return out;
}

const ads = (over: Partial<AdsReading> = {}): AdsReading => ({
  connected: true,
  spend: 5_000_00,
  clicks: 2_000,
  purchasesByDay: perDay(WINDOW.from, WINDOW.to, 4),
  purchaseLabelled: true,
  ...over,
});

function shopInput(over: Partial<AuditInput> = {}): AuditInput {
  return {
    now: `${TODAY}T10:00:00.000Z`,
    today: TODAY,
    shop: true,
    window: WINDOW,
    site: { kind: "ok", url: "https://sklep-przyklad.pl/", finalUrl: "https://sklep-przyklad.pl/", truncated: false, scan: scanOf(FULL_HEAD) },
    ga4: {
      connected: true,
      sessionsByDay: perDay(WINDOW.from, TODAY, 500),
      purchasesByDay: perDay(WINDOW.from, WINDOW.to, 10),
    },
    keyEvents: {
      kind: "ok",
      events: [
        { name: "page_view", count: 20_000, keyEvents: 0 },
        { name: "purchase", count: 140, keyEvents: 140 },
      ],
    },
    meta: ads(),
    google: ads({ purchasesByDay: perDay(WINDOW.from, WINDOW.to, 3) }),
    // 10.5 orders a day on average: GA4's 10 is ~95%.
    shopOrders: { feed: "ok", ordersByDay: { ...perDay(WINDOW.from, WINDOW.to, 10), [WINDOW.to]: 17 } },
    ...over,
  };
}

function engagementInput(over: Partial<AuditInput> = {}): AuditInput {
  return {
    ...shopInput(),
    shop: false,
    ga4: { connected: true, sessionsByDay: perDay(WINDOW.from, TODAY, 300), purchasesByDay: null },
    keyEvents: {
      kind: "ok",
      events: [
        { name: "page_view", count: 9_000, keyEvents: 0 },
        { name: "generate_lead", count: 42, keyEvents: 42 },
        { name: "click_phone", count: 17, keyEvents: 17 },
      ],
    },
    meta: ads({ purchasesByDay: null }),
    google: ads({ purchasesByDay: null }),
    shopOrders: null,
    ...over,
  };
}

const byId = (checks: readonly AuditCheck[], id: CheckId) => checks.find((c) => c.id === id);
const statusOf = (input: AuditInput, id: CheckId) => byId(assessTracking(input).checks, id)?.status;

describe("assessTracking: a healthy shop", () => {
  const r = assessTracking(shopInput());

  test("every check passes and the headline says so", () => {
    assert.deepEqual(
      r.checks.map((c) => [c.id, c.status]),
      [
        ["ga4-tag", "ok"],
        ["meta-pixel", "ok"],
        ["consent", "ok"],
        ["ga4-sessions", "ok"],
        ["ga4-key-events", "ok"],
        ["ga4-purchases", "ok"],
        ["meta-purchases", "ok"],
        ["google-conversions", "ok"],
      ]
    );
    assert.equal(r.headline, "Mierzenie wygląda dobrze");
    assert.equal(r.subline, "Nie znaleźliśmy problemów.");
  });

  test("the estimate compares the shop's days", () => {
    assert.ok(r.estimate);
    assert.equal(r.estimate.days, 14);
    assert.equal(r.estimate.shopOrders, 147);
    assert.equal(r.estimate.ga4Purchases, 140);
    assert.equal(r.estimate.ga4Missing, 7);
    assert.equal(r.estimate.metaPurchases, 56);
    assert.equal(r.estimate.googlePurchases, 42);
    assert.equal(r.estimateNote, null);
    assert.match(byId(r.checks, "ga4-purchases")!.summary, /GA4 widzi 95% zamówień/);
    assert.match(byId(r.checks, "meta-purchases")!.summary, /56 z 147 zamówień \(38%\)/);
  });

  test("the website facts", () => {
    assert.equal(r.website.error, null);
    assert.deepEqual(r.website.notes, []);
    assert.match(byId(r.checks, "consent")!.summary, /v2/);
    assert.match(byId(r.checks, "consent")!.summary, /CookieYes/);
  });
});

describe("assessTracking: purchase gaps", () => {
  test("GA4 missing 30% of orders is bad, with the monthly scale", () => {
    const r = assessTracking(shopInput({ ga4: { ...shopInput().ga4!, purchasesByDay: perDay(WINDOW.from, WINDOW.to, 7) } }));
    const c = byId(r.checks, "ga4-purchases")!;
    assert.equal(c.status, "bad");
    assert.match(c.summary, /GA4 nie widzi ok\. 49 z 147 zamówień \(33%\)/);
    assert.equal(r.estimate?.ga4MissingMonthly, 105);
    assert.equal(r.headline, "1 rzecz do poprawy");
    assert.match(r.subline, /GA4 nie widzi ok\. 49 z 147 zamówień \(33%\) - to ok\. 105 w miesiącu\./);
  });

  test("a 15% gap is a warning", () => {
    const orders = perDay(WINDOW.from, WINDOW.to, 20);
    const input = shopInput({
      shopOrders: { feed: "ok", ordersByDay: orders },
      ga4: { ...shopInput().ga4!, purchasesByDay: perDay(WINDOW.from, WINDOW.to, 17) },
    });
    assert.equal(statusOf(input, "ga4-purchases"), "warn");
  });

  test("GA4 counting more than the shop points at a double purchase event", () => {
    const input = shopInput({ ga4: { ...shopInput().ga4!, purchasesByDay: perDay(WINDOW.from, WINDOW.to, 14) } });
    const c = byId(assessTracking(input).checks, "ga4-purchases")!;
    assert.equal(c.status, "warn");
    assert.match(c.summary, /więcej zakupów/);
  });

  test("Meta reporting no purchases despite spend is bad", () => {
    const input = shopInput({ meta: ads({ purchasesByDay: {} }) });
    const c = byId(assessTracking(input).checks, "meta-purchases")!;
    assert.equal(c.status, "bad");
    assert.match(c.summary, /5\u00a0000 zł wydatków/);
    assert.match(c.summary, /sklep miał 147 zamówień/);
  });

  test("Meta claiming more than every order points at missing deduplication", () => {
    const input = shopInput({ meta: ads({ purchasesByDay: perDay(WINDOW.from, WINDOW.to, 13) }) });
    const c = byId(assessTracking(input).checks, "meta-purchases")!;
    assert.equal(c.status, "warn");
    assert.match(c.fix!, /event_id/);
  });

  test("Meta zero on a tiny budget is not judged", () => {
    const input = shopInput({ meta: ads({ spend: 50_00, clicks: 30, purchasesByDay: {} }) });
    assert.equal(statusOf(input, "meta-purchases"), "unknown");
  });

  test("Google Ads double counting vs the shop", () => {
    const input = shopInput({ google: ads({ purchasesByDay: perDay(WINDOW.from, WINDOW.to, 12) }) });
    assert.equal(statusOf(input, "google-conversions"), "warn");
  });

  test("Google Ads without purchase labels speaks of conversions", () => {
    const input = shopInput({ google: ads({ purchaseLabelled: false }) });
    const c = byId(assessTracking(input).checks, "google-conversions")!;
    assert.equal(c.status, "ok");
    assert.match(c.summary, /56 konwersji/);
    // Unlabelled conversions never enter the leak estimate.
    assert.equal(assessTracking(input).estimate?.googlePurchases, null);
  });

  test("no purchases in GA4 at all, with plenty of traffic", () => {
    const input = shopInput({ shopOrders: { feed: "none", ordersByDay: {} }, ga4: { ...shopInput().ga4!, purchasesByDay: {} } });
    const c = byId(assessTracking(input).checks, "ga4-purchases")!;
    assert.equal(c.status, "bad");
    assert.match(c.summary, /7\u00a0000 wizytach/);
  });
});

describe("assessTracking: shop feed states", () => {
  test("no feed: no estimate, a note on how to get one", () => {
    const r = assessTracking(shopInput({ shopOrders: { feed: "none", ordersByDay: {} } }));
    assert.equal(r.estimate, null);
    assert.match(r.estimateNote!, /Podłącz dane o zamówieniach/);
  });

  test("a silent feed is called out", () => {
    const r = assessTracking(shopInput({ shopOrders: { feed: "silent", ordersByDay: {} } }));
    assert.match(r.estimateNote!, /nie przysłał zamówień/);
  });

  test("too few orders: shares are not quoted", () => {
    const r = assessTracking(shopInput({ shopOrders: { feed: "ok", ordersByDay: { [WINDOW.to]: 6 } } }));
    assert.match(r.estimateNote!, /6 zamówień - za mało/);
    assert.doesNotMatch(byId(r.checks, "ga4-purchases")!.summary, /widzi|nie widzi/);
  });

  test("only the days the shop reported are compared", () => {
    const est = estimateLeak(shopInput({ shopOrders: { feed: "ok", ordersByDay: perDay("2026-12-23", WINDOW.to, 10) } }));
    assert.equal(est?.days, 7);
    assert.equal(est?.shopOrders, 70);
    assert.equal(est?.ga4Purchases, 70);
  });
});

describe("assessTracking: website verdicts", () => {
  test("GTM only: GA4 visits flowing prove the tag", () => {
    const scan = scanOf(`<script>j.src='https://www.googletagmanager.com/gtm.js?id='+i;})(window,document,'script','dataLayer','GTM-TEST12');</script>`);
    const r = assessTracking(engagementInput({ site: { ...shopInput().site, scan } as AuditInput["site"] }));
    const tag = byId(r.checks, "ga4-tag")!;
    assert.equal(tag.status, "ok");
    assert.match(tag.summary, /działa przez Google Tag Manager \(GTM-TEST12\)/);
    assert.equal(byId(r.checks, "meta-pixel")!.status, "unknown");
    assert.match(byId(r.checks, "meta-pixel")!.summary, /może być w Google Tag Manager/);
    assert.equal(byId(r.checks, "consent")!.status, "unknown");
  });

  test("GTM only and no visits: honest unknown, not a verdict", () => {
    const scan = scanOf(`<script>(window,document,'script','dataLayer','GTM-TEST12');</script>`);
    const input = engagementInput({
      site: { ...shopInput().site, scan } as AuditInput["site"],
      ga4: { connected: true, sessionsByDay: {}, purchasesByDay: null },
    });
    const r = assessTracking(input);
    assert.equal(byId(r.checks, "ga4-tag")!.status, "unknown");
    assert.match(byId(r.checks, "ga4-tag")!.summary, /nie widać tagu GA4 w kodzie strony - może być w/i);
    assert.equal(byId(r.checks, "ga4-sessions")!.status, "bad");
  });

  test("nothing on the page while Meta ads run", () => {
    const r = assessTracking(engagementInput({ site: { ...shopInput().site, scan: scanOf("") } as AuditInput["site"], ga4: { connected: false, sessionsByDay: {}, purchasesByDay: null }, keyEvents: { kind: "not-connected" } }));
    assert.equal(byId(r.checks, "ga4-tag")!.status, "bad");
    assert.equal(byId(r.checks, "meta-pixel")!.status, "bad");
    assert.equal(byId(r.checks, "consent")!.status, "bad");
    assert.equal(byId(r.checks, "ga4-sessions")!.status, "unknown");
    assert.equal(byId(r.checks, "ga4-key-events"), undefined);
    assert.equal(r.headline, "3 rzeczy do poprawy");
    assert.match(r.subline, /1 rzecz do sprawdzenia ręcznie/);
  });

  test("no pixel and no Meta ads: not a problem yet", () => {
    const r = assessTracking(engagementInput({ site: { ...shopInput().site, scan: scanOf("") } as AuditInput["site"], meta: ads({ spend: 0, purchasesByDay: null }) }));
    assert.equal(byId(r.checks, "meta-pixel")!.status, "unknown");
  });

  test("a banner without Consent Mode in the HTML: check the banner's settings", () => {
    const scan = scanOf(`<script src="https://consent.cookiebot.com/uc.js"></script><script>gtag('config','G-TEST123456');</script>`);
    const c = byId(assessTracking(shopInput({ site: { ...shopInput().site, scan } as AuditInput["site"] })).checks, "consent")!;
    assert.equal(c.status, "unknown");
    assert.match(c.fix!, /panelu Cookiebot/);
  });

  test("tags parked until consent without Consent Mode: a warning", () => {
    const scan = scanOf(
      `<script src="https://consent.cookiebot.com/uc.js"></script><script type="text/plain" data-cookieconsent="statistics">gtag('config','G-TEST123456');</script>`
    );
    const c = byId(assessTracking(shopInput({ site: { ...shopInput().site, scan } as AuditInput["site"] })).checks, "consent")!;
    assert.equal(c.status, "warn");
    assert.match(c.summary, /dopiero po zgodzie/);
  });

  test("Consent Mode v1 is a warning", () => {
    const scan = scanOf(`<script>gtag('consent','default',{ad_storage:'denied'});gtag('config','G-TEST123456');</script>`);
    assert.equal(statusOf(shopInput({ site: { ...shopInput().site, scan } as AuditInput["site"] }), "consent"), "warn");
  });

  test("two GA4 IDs are a warning; an old UA alone is bad", () => {
    const two = scanOf(`<script>gtag('config','G-AAAA111111');gtag('config','G-BBBB222222');</script>`);
    assert.equal(statusOf(shopInput({ site: { ...shopInput().site, scan: two } as AuditInput["site"] }), "ga4-tag"), "warn");
    const ua = scanOf(`<script>ga('create','UA-1234567-1','auto');</script>`);
    const input = shopInput({
      site: { ...shopInput().site, scan: ua } as AuditInput["site"],
      ga4: { connected: true, sessionsByDay: {}, purchasesByDay: {} },
    });
    const c = byId(assessTracking(input).checks, "ga4-tag")!;
    assert.equal(c.status, "bad");
    assert.match(c.summary, /Universal Analytics \(UA-1234567-1\)/);
  });

  test("a site that can't be fetched: data checks only", () => {
    const r = assessTracking(shopInput({ site: { kind: "error", url: "https://sklep-przyklad.pl/", message: "Strona nie odpowiedziała w 8 s." } }));
    assert.equal(r.website.error, "Strona nie odpowiedziała w 8 s.");
    assert.equal(byId(r.checks, "ga4-tag"), undefined);
    assert.equal(r.checks[0].id, "ga4-sessions");
    assert.equal(r.headline, "Dane spływają, strony nie udało się sprawdzić");
  });

  test("a bot wall counts as unreadable", () => {
    const scan = scanHtml(`<html><head><title>Just a moment...</title></head><body></body></html>`);
    const r = assessTracking(shopInput({ site: { ...shopInput().site, scan } as AuditInput["site"] }));
    assert.match(r.website.error!, /ochronę przed botami/);
    assert.equal(byId(r.checks, "consent"), undefined);
  });

  test("no website address yet", () => {
    const r = assessTracking(shopInput({ site: { kind: "no-url" } }));
    assert.equal(r.website.url, null);
    assert.equal(r.headline, "Dane spływają, brakuje adresu strony");
  });

  test("a redirect to another host is noted", () => {
    const r = assessTracking(shopInput({ site: { ...shopInput().site, finalUrl: "https://nowy-sklep-przyklad.pl/" } as AuditInput["site"] }));
    assert.match(r.website.notes[0], /przekierowała na nowy-sklep-przyklad\.pl/);
  });
});

describe("assessTracking: GA4 data", () => {
  test("visits stopped a few days ago", () => {
    const input = engagementInput({ ga4: { connected: true, sessionsByDay: perDay(WINDOW.from, "2026-12-24", 300), purchasesByDay: null } });
    const c = byId(assessTracking(input).checks, "ga4-sessions")!;
    assert.equal(c.status, "bad");
    assert.match(c.summary, /z 24\.12/);
  });

  test("no key events: a warning that names candidates", () => {
    const input = engagementInput({
      keyEvents: {
        kind: "ok",
        events: [
          { name: "page_view", count: 9_000, keyEvents: 0 },
          { name: "form_start", count: 80, keyEvents: 0 },
          { name: "form_submit", count: 34, keyEvents: 0 },
        ],
      },
    });
    const c = byId(assessTracking(input).checks, "ga4-key-events")!;
    assert.equal(c.status, "warn");
    assert.match(c.summary, /zdarzenia form_submit, które można oznaczyć/);
    assert.doesNotMatch(c.summary, /form_start/);
  });

  test("GA4 events unavailable: unknown", () => {
    assert.equal(statusOf(engagementInput({ keyEvents: { kind: "failed" } }), "ga4-key-events"), "unknown");
  });

  test("a shop whose purchase is not a key event", () => {
    const input = shopInput({ keyEvents: { kind: "ok", events: [{ name: "page_view", count: 100, keyEvents: 0 }, { name: "sign_up", count: 5, keyEvents: 5 }] } });
    const c = byId(assessTracking(input).checks, "ga4-key-events")!;
    assert.equal(c.status, "warn");
    assert.match(c.fix!, /purchase/);
  });
});

describe("assessTracking: engagement clients", () => {
  const r = assessTracking(engagementInput());

  test("only visits and key events among the data checks", () => {
    assert.deepEqual(
      r.checks.filter((c) => c.area === "data").map((c) => c.id),
      ["ga4-sessions", "ga4-key-events"]
    );
    assert.equal(r.estimate, null);
    assert.equal(r.estimateNote, null);
  });

  test("no sales words, no money, no lead counts", () => {
    const text = JSON.stringify(r);
    assert.doesNotMatch(text, /zakup|zamówie|przych|ROAS| zł/i);
    const keyEvents = byId(r.checks, "ga4-key-events")!;
    assert.equal(keyEvents.status, "ok");
    assert.equal(keyEvents.summary, "Zdarzenia kluczowe spływają: generate_lead, click_phone.");
  });

  test("the pixel advice speaks of visits and contacts", () => {
    const bad = assessTracking(engagementInput({ site: { ...shopInput().site, scan: scanOf("") } as AuditInput["site"] }));
    assert.match(byId(bad.checks, "meta-pixel")!.fix!, /wizyty i kontakty/);
  });
});

describe("helpers", () => {
  test("Polish plurals", () => {
    assert.equal(plural(1, "rzecz", "rzeczy", "rzeczy"), "rzecz");
    assert.equal(plural(3, "zamówienie", "zamówienia", "zamówień"), "zamówienia");
    assert.equal(plural(5, "zamówienie", "zamówienia", "zamówień"), "zamówień");
    assert.equal(plural(12, "zamówienie", "zamówienia", "zamówień"), "zamówień");
    assert.equal(plural(22, "zamówienie", "zamówienia", "zamówień"), "zamówienia");
    assert.equal(plural(0, "zamówienie", "zamówienia", "zamówień"), "zamówień");
  });

  test("cooldown minutes left", () => {
    const now = "2026-12-31T10:00:00.000Z";
    assert.equal(cooldownLeftMin(null, now, 10), 0);
    assert.equal(cooldownLeftMin("2026-12-31T09:55:30.000Z", now, 10), 6);
    assert.equal(cooldownLeftMin("2026-12-31T09:49:00.000Z", now, 10), 0);
    assert.equal(cooldownLeftMin("junk", now, 10), 0);
  });

  test("stored payloads: current shape only", () => {
    const r = assessTracking(shopInput());
    assert.deepEqual(readStoredAudit(JSON.parse(JSON.stringify(r))), r);
    assert.equal(readStoredAudit(null), null);
    assert.equal(readStoredAudit({ version: 0, checks: [] }), null);
    assert.equal(readStoredAudit("x"), null);
  });

  test("Meta purchases per stored row", () => {
    assert.equal(metaRowPurchases(3, null), 3);
    assert.equal(metaRowPurchases("2", null), 2);
    // No stored count: the broadest purchase action, never their sum.
    const actions = [
      { action_type: "offsite_conversion.fb_pixel_purchase", value: "4" },
      { action_type: "omni_purchase", value: "5" },
      { action_type: "link_click", value: "90" },
    ];
    assert.equal(metaRowPurchases(null, actions), 5);
    assert.equal(metaRowPurchases(undefined, [{ action_type: "lead", value: "7" }]), 0);
    assert.equal(metaRowPurchases(null, "junk"), 0);
  });

  test("deterministic", () => {
    assert.deepEqual(assessTracking(shopInput()), assessTracking(shopInput()));
  });
});

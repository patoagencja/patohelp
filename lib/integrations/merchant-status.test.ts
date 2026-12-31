import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  addPage,
  buildAdsSignal,
  buildSalesSignal,
  classifyMerchantError,
  emptySnapshot,
  finishScan,
  isOutOfStock,
  issueTopic,
  MAX_ITEMS,
  MAX_PAGES,
  merchantAccessMessage,
  merchantDue,
  nameKey,
  normalizeMerchantId,
  parseMerchantPage,
  parseMerchantProduct,
  readMerchantConfig,
  readMerchantSnapshot,
  recordAccessOk,
  recordFailure,
  RETRY_ACCESS_MS,
  resumableScan,
  SCAN_EVERY_MS,
  SCAN_MAX_AGE_MS,
  scanComplete,
  shoppingCostsFromRows,
  startScan,
  type MerchantConfig,
  type MerchantSnapshot,
  type TrafficSignals,
} from "./merchant-status.ts";

// Fictional shop, products and ids only.
const MERCHANT = "5550001234";
const TODAY = "2026-12-30";
const NOW_ISO = "2026-12-30T09:00:00.000Z";
const NOW = Date.parse(NOW_ISO);
const WINDOW_ADS = { from: "2026-12-23", to: "2026-12-29" };
const WINDOW_SALES = { from: "2026-12-16", to: "2026-12-29" };

/** A Merchant API v1 product (productAttributes, enum availability). */
function v1Product(over: Record<string, unknown> = {}, attrs: Record<string, unknown> = {}, status: Record<string, unknown> = {}) {
  return {
    name: `accounts/${MERCHANT}/products/pl~PL~${String(over.offerId ?? "SOFA-LINA-3")}`,
    offerId: "SOFA-LINA-3",
    contentLanguage: "pl",
    feedLabel: "PL",
    productAttributes: {
      title: "Sofa Lina 3-osobowa, szara",
      link: "https://sklep-przyklad.pl/sofa-lina-3?utm_source=feed",
      availability: "IN_STOCK",
      price: { amountMicros: "1899000000", currencyCode: "PLN" },
      ...attrs,
    },
    productStatus: {
      destinationStatuses: [
        { reportingContext: "SHOPPING_ADS", approvedCountries: ["PL"] },
        { reportingContext: "FREE_LISTINGS", approvedCountries: ["PL"] },
      ],
      itemLevelIssues: [],
      ...status,
    },
    ...over,
  };
}

const DISAPPROVED_STATUS = {
  destinationStatuses: [
    { reportingContext: "SHOPPING_ADS", disapprovedCountries: ["PL"] },
    { reportingContext: "FREE_LISTINGS", disapprovedCountries: ["PL"] },
  ],
  itemLevelIssues: [
    {
      code: "price_mismatch",
      severity: "DISAPPROVED",
      resolution: "MERCHANT_ACTION",
      attribute: "price",
      reportingContext: "SHOPPING_ADS",
      description: "Mismatched value (page crawl) [price]",
      applicableCountries: ["PL"],
    },
    {
      code: "image_too_small",
      severity: "DEMOTED",
      attribute: "image link",
      reportingContext: "SHOPPING_ADS",
      description: "Image too small",
    },
  ],
};

function signals(over: Partial<TrafficSignals> = {}): TrafficSignals {
  return {
    ads: {
      status: "ok",
      ...WINDOW_ADS,
      total: 500_000,
      byItem: {
        "sofa-lina-3": { value: 12_040, count: 34 },
        "fotel-ola": { value: 8_000, count: 20 },
        "stolik-ida": { value: 3_500, count: 9 },
        "lampa-ewa": { value: 900, count: 3 },
      },
    },
    sales: null,
    ...over,
  };
}

describe("merchant id and config", () => {
  test("digits, spaces and dashes; anything else is no id", () => {
    assert.equal(normalizeMerchantId("5550001234"), "5550001234");
    assert.equal(normalizeMerchantId(" 555-000 1234 "), "5550001234");
    assert.equal(normalizeMerchantId("1234"), null);
    assert.equal(normalizeMerchantId("abc123456"), null);
    assert.equal(normalizeMerchantId(""), null);
    assert.equal(normalizeMerchantId(null), null);
    assert.equal(normalizeMerchantId("123456789012345678901"), null);
  });

  test("a stored config with a valid id, else null", () => {
    assert.deepEqual(readMerchantConfig({ merchantId: "5550001234", savedAt: NOW_ISO, savedBy: "anna@agencja-przyklad.pl" }), {
      merchantId: "5550001234",
      savedAt: NOW_ISO,
      savedBy: "anna@agencja-przyklad.pl",
    });
    assert.equal(readMerchantConfig({ merchantId: "x" }), null);
    assert.equal(readMerchantConfig(null), null);
    assert.equal(readMerchantConfig([]), null);
  });
});

describe("Merchant API products", () => {
  test("availability spellings across API versions", () => {
    for (const v of ["OUT_OF_STOCK", "out of stock", "out-of-stock", "Out_Of_Stock"]) assert.equal(isOutOfStock(v), true, v);
    for (const v of ["IN_STOCK", "in stock", "PREORDER", "backorder", "", null, undefined]) assert.equal(isOutOfStock(v), false, String(v));
  });

  test("an in-stock, approved v1 product is no problem", () => {
    const o = parseMerchantProduct(v1Product());
    assert.ok(o);
    assert.equal(o.offerId, "SOFA-LINA-3");
    assert.equal(o.title, "Sofa Lina 3-osobowa, szara");
    assert.equal(o.outOfStock, false);
    assert.equal(o.disapproved, false);
    assert.deepEqual(o.reasons, []);
    assert.equal(o.local, false);
  });

  test("v1 out of stock", () => {
    const o = parseMerchantProduct(v1Product({}, { availability: "OUT_OF_STOCK" }));
    assert.equal(o?.outOfStock, true);
    assert.equal(o?.disapproved, false);
  });

  test("v1 disapproved for Shopping ads, with the issue as topic and reason (demotions ignored)", () => {
    const o = parseMerchantProduct(v1Product({}, {}, DISAPPROVED_STATUS));
    assert.equal(o?.disapproved, true);
    assert.deepEqual(o?.topics, ["price"]);
    assert.deepEqual(o?.reasons, ["Mismatched value (page crawl) [price]"]);
  });

  test("approved in one country, disapproved in another: still runs, not counted", () => {
    const o = parseMerchantProduct(
      v1Product({}, {}, {
        destinationStatuses: [{ reportingContext: "SHOPPING_ADS", approvedCountries: ["DE"], disapprovedCountries: ["PL"] }],
      })
    );
    assert.equal(o?.disapproved, false);
  });

  test("pending review is not disapproved", () => {
    const o = parseMerchantProduct(
      v1Product({}, {}, {
        destinationStatuses: [{ reportingContext: "SHOPPING_ADS", pendingCountries: ["PL"], disapprovedCountries: ["CZ"] }],
      })
    );
    assert.equal(o?.disapproved, false);
  });

  test("disapproved for free listings only doesn't touch the ads", () => {
    const o = parseMerchantProduct(
      v1Product({}, {}, {
        destinationStatuses: [
          { reportingContext: "SHOPPING_ADS", approvedCountries: ["PL"] },
          { reportingContext: "FREE_LISTINGS", disapprovedCountries: ["PL"] },
        ],
        itemLevelIssues: [{ code: "missing_shipping", severity: "DISAPPROVED", reportingContext: "FREE_LISTINGS", description: "Missing shipping" }],
      })
    );
    assert.equal(o?.disapproved, false);
    assert.deepEqual(o?.reasons, []);
  });

  test("no destination statuses: a disapproving ads issue decides", () => {
    const o = parseMerchantProduct(
      v1Product({}, {}, {
        destinationStatuses: [],
        itemLevelIssues: [{ code: "landing_page_error", severity: "DISAPPROVED", attribute: "link", description: "Unavailable landing page" }],
      })
    );
    assert.equal(o?.disapproved, true);
    assert.deepEqual(o?.topics, ["landing_page"]);
  });

  test("v1beta shape: attributes and lower-case availability; Content-API-like status words", () => {
    const o = parseMerchantProduct({
      offerId: "fotel-ola",
      channel: "ONLINE",
      attributes: { title: "Fotel Ola", link: "https://sklep-przyklad.pl/fotel-ola", availability: "out of stock" },
      productStatus: { destinationStatuses: [{ destination: "Shopping", status: "disapproved" }] },
    });
    assert.equal(o?.title, "Fotel Ola");
    assert.equal(o?.outOfStock, true);
    assert.equal(o?.disapproved, true);
  });

  test("local inventory is marked; no offer id is no product", () => {
    assert.equal(parseMerchantProduct({ offerId: "x1", channel: "LOCAL" })?.local, true);
    assert.equal(parseMerchantProduct({ offerId: "x2", legacyLocal: true })?.local, true);
    assert.equal(parseMerchantProduct({ productAttributes: { title: "?" } }), null);
    assert.equal(parseMerchantProduct("nope"), null);
  });

  test("a page with its next token; the last page has none", () => {
    const page = parseMerchantPage({ products: [v1Product(), { bad: true }], nextPageToken: "tok-2" });
    assert.equal(page.offers.length, 1);
    assert.equal(page.nextPageToken, "tok-2");
    assert.equal(parseMerchantPage({ products: [] }).nextPageToken, null);
    assert.deepEqual(parseMerchantPage(null), { offers: [], nextPageToken: null });
  });

  test("issue topics from codes and attributes", () => {
    assert.equal(issueTopic("price_mismatch", "price"), "price");
    assert.equal(issueTopic("availability_mismatch", null), "availability");
    assert.equal(issueTopic("image_link_broken", "image link"), "image");
    assert.equal(issueTopic("landing_page_error", "link"), "landing_page");
    assert.equal(issueTopic("missing_gtin", "gtin"), "identifier");
    assert.equal(issueTopic("missing_shipping", null), "shipping");
    assert.equal(issueTopic("policy_violation", null), "policy");
    assert.equal(issueTopic("title_too_long", "title"), "data");
    assert.equal(issueTopic("weird", null), "other");
  });
});

describe("access errors", () => {
  test("Merchant API off in the Cloud project", () => {
    const f = classifyMerchantError(403, {
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message: "Merchant API has not been used in project 123456789000 before or it is disabled.",
        details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" }],
      },
    });
    assert.equal(f.access, "api_disabled");
    assert.equal(f.transient, false);
    assert.match(f.detail, /has not been used/);
  });

  test("no access to the account", () => {
    const f = classifyMerchantError(403, {
      error: { code: 403, status: "PERMISSION_DENIED", message: "The caller does not have access to the accounts: [5550001234]" },
    });
    assert.equal(f.access, "denied");
  });

  test("project not registered with the account", () => {
    const f = classifyMerchantError(403, {
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message: "GCP project with id kaleido-przyklad and number 123456789000 is not registered with the merchant account.",
      },
    });
    assert.equal(f.access, "not_registered");
  });

  test("a suspended account is no access problem of ours to switch on", () => {
    const f = classifyMerchantError(403, { error: { status: "PERMISSION_DENIED", message: "The account 5550001234 is disabled." } });
    assert.equal(f.access, "denied");
  });

  test("unknown account, malformed id, dead key", () => {
    assert.equal(classifyMerchantError(404, { error: { status: "NOT_FOUND", message: "Requested entity was not found." } }).access, "not_found");
    assert.equal(
      classifyMerchantError(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid parent: accounts/12" } }).access,
      "not_found"
    );
    assert.equal(classifyMerchantError(401, { error: { status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." } }).access, "key_invalid");
  });

  test("passing trouble and a refused page token", () => {
    const busy = classifyMerchantError(429, { error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } });
    assert.equal(busy.access, "error");
    assert.equal(busy.transient, true);
    assert.equal(classifyMerchantError(503, "<html><body>Service Unavailable</body></html>").transient, true);
    const token = classifyMerchantError(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid page token." } });
    assert.equal(token.transient, true);
    assert.equal(token.badPageToken, true);
  });

  test("the agency's message names the fix", () => {
    assert.match(merchantAccessMessage("denied"), /Brak dostępu – dodaj konto serwisowe w Merchant Center/);
    assert.match(merchantAccessMessage("api_disabled", { projectId: "kaleido-przyklad" }), /kaleido-przyklad.*Merchant API.*Włącz/);
    assert.match(merchantAccessMessage("no_key"), /GOOGLE_ADS_SERVICE_ACCOUNT_JSON/);
    assert.match(merchantAccessMessage("not_found"), /ID/);
  });
});

describe("signals", () => {
  test("shopping rows: cost to grosze at the rate, clicks summed, case-free ids, our merchant only", () => {
    const rows = [
      { segments: { product_item_id: "sofa-lina-3", product_merchant_id: MERCHANT }, metrics: { cost_micros: 100_400_000, clicks: 30 } },
      { segments: { product_item_id: "SOFA-LINA-3", product_merchant_id: MERCHANT }, metrics: { cost_micros: 20_000_000, clicks: 4 } },
      { segments: { product_item_id: "obcy-1", product_merchant_id: "9990001111" }, metrics: { cost_micros: 50_000_000, clicks: 9 } },
      { segments: {}, metrics: { cost_micros: 1 } },
    ];
    const pln = shoppingCostsFromRows(rows, MERCHANT, 1);
    assert.deepEqual(pln.get("sofa-lina-3"), { value: 12_040, count: 34 });
    assert.equal(pln.has("obcy-1"), false);
    // EUR account at 4.25.
    const eur = shoppingCostsFromRows(rows.slice(0, 1), MERCHANT, 4.25);
    assert.equal(eur.get("sofa-lina-3")?.value, 42_670);
    // A merchant id no row has (an advanced account's own id): every row.
    assert.equal(shoppingCostsFromRows(rows, "1112223334", 1).size, 2);
  });

  test("ads signal: merged accounts, status when nothing answered or nothing reported", () => {
    const a = new Map([["sofa-lina-3", { value: 100, count: 1 }]]);
    const b = new Map([["sofa-lina-3", { value: 50, count: 2 }], ["fotel-ola", { value: 10, count: 1 }]]);
    const s = buildAdsSignal([a, b, null], WINDOW_ADS);
    assert.equal(s.status, "ok");
    assert.equal(s.total, 160);
    assert.deepEqual(s.byItem["sofa-lina-3"], { value: 150, count: 3 });
    assert.equal(buildAdsSignal([null], WINDOW_ADS).status, "failed");
    assert.equal(buildAdsSignal([new Map()], WINDOW_ADS).status, "none");
    assert.equal(buildAdsSignal([], WINDOW_ADS).status, "none");
  });

  test("sales signal: the shop's own feed by name first, else GA4 by id and name", () => {
    const shop = buildSalesSignal(
      [
        { product: "Sofa Lina 3-osobowa, szara", orders: 2, revenue_minor_units: 379_800 },
        { product: "sofa lina 3 osobowa szara", orders: 1, revenue_minor_units: 189_900 },
        { product: "", orders: 9, revenue_minor_units: 999_999 },
      ],
      [{ item_id: "X", item_name: "Inne", quantity: 1, revenue_minor_units: 100 }],
      WINDOW_SALES
    );
    assert.equal(shop.source, "shop");
    assert.equal(shop.total, 569_700);
    assert.deepEqual(shop.byName[nameKey("Sofa Lina 3-osobowa, szara")], { value: 569_700, count: 3 });

    const ga4 = buildSalesSignal([], [{ item_id: "FOTEL-OLA", item_name: "Fotel Ola", quantity: 2, revenue_minor_units: 120_000 }], WINDOW_SALES);
    assert.equal(ga4.source, "ga4");
    assert.deepEqual(ga4.byId["fotel-ola"], { value: 120_000, count: 2 });
    assert.deepEqual(ga4.byName["fotel ola"], { value: 120_000, count: 2 });

    assert.equal(buildSalesSignal(null, null, WINDOW_SALES).status, "failed");
    assert.equal(buildSalesSignal([], [], WINDOW_SALES).status, "none");
  });

  test("name keys ignore case, accents and punctuation", () => {
    assert.equal(nameKey("Łóżko  „Zośka” 160×200!"), "lozko zoska 160 200");
  });
});

describe("scan", () => {
  const page1 = parseMerchantPage({
    products: [
      v1Product({ offerId: "SOFA-LINA-3" }, { availability: "OUT_OF_STOCK" }),
      v1Product({ offerId: "FOTEL-OLA" }, { title: "Fotel Ola" }, DISAPPROVED_STATUS),
      v1Product({ offerId: "PUF-KAI" }, { title: "Puf Kai", availability: "OUT_OF_STOCK" }), // no signal
      v1Product({ offerId: "LAMPA-EWA" }, { title: "Lampa Ewa" }), // fine
      v1Product({ offerId: "STOJAK-LOC", channel: "LOCAL" }, { availability: "OUT_OF_STOCK" }),
    ],
    nextPageToken: "tok-2",
  });
  const page2 = parseMerchantPage({
    products: [
      // Same offer in a second feed: merges into the first.
      v1Product({ offerId: "SOFA-LINA-3", feedLabel: "DE" }, { availability: "OUT_OF_STOCK" }, DISAPPROVED_STATUS),
      v1Product({ offerId: "STOLIK-IDA" }, { title: "Stolik Ida", availability: "out of stock" }),
    ],
  });

  test("pages add up; only problems with a signal are kept; local inventory skipped", () => {
    let scan = startScan(NOW_ISO, signals());
    scan = addPage(scan, page1.offers, page1.nextPageToken);
    assert.equal(scan.pages, 1);
    assert.equal(scan.pageToken, "tok-2");
    assert.equal(scanComplete(scan), false);
    assert.equal(scan.scanned, 4);
    assert.equal(scan.outOfStock, 2);
    assert.equal(scan.disapproved, 1);
    assert.deepEqual(Object.keys(scan.problems).sort(), ["fotel-ola", "sofa-lina-3"]);
    scan = addPage(scan, page2.offers, page2.nextPageToken);
    assert.equal(scanComplete(scan), true);
    assert.equal(scan.problems["sofa-lina-3"].disapproved, true);
    assert.equal(scan.problems["sofa-lina-3"].outOfStock, true);
    assert.equal(scan.problems["stolik-ida"].cost, 3_500);
  });

  test("a finished scan ranks by ad cost and starts the alert's day", () => {
    let scan = startScan(NOW_ISO, signals());
    scan = addPage(scan, page1.offers, page1.nextPageToken);
    scan = addPage(scan, page2.offers, null);
    const snap = finishScan(emptySnapshot(MERCHANT), scan, TODAY, NOW_ISO);
    assert.equal(snap.access, "ok");
    assert.equal(snap.basis, "ads");
    assert.deepEqual(snap.items.map((i) => i.offerId), ["SOFA-LINA-3", "FOTEL-OLA", "STOLIK-IDA"]);
    assert.equal(snap.adsTotal, 500_000);
    assert.equal(snap.since, TODAY);
    assert.deepEqual(snap.catalog, { products: 6, outOfStock: 4, disapproved: 2, partial: false });
    assert.equal(snap.scan, null);

    // Next scan, problem still there: the day is kept.
    const later = finishScan(snap, scan, "2027-01-02", "2027-01-02T09:00:00.000Z");
    assert.equal(later.since, TODAY);
    // Nothing left: no day.
    const clean = finishScan(later, addPage(startScan(NOW_ISO, signals()), [], null), "2027-01-03", NOW_ISO);
    assert.equal(clean.basis, "none");
    assert.equal(clean.since, null);
    assert.deepEqual(clean.items, []);
  });

  test("no product reported by ads: the shop's sales decide", () => {
    const s = signals({
      ads: { status: "none", ...WINDOW_ADS, total: 0, byItem: {} },
      sales: buildSalesSignal([{ product: "Fotel Ola", orders: 3, revenue_minor_units: 360_000 }], null, WINDOW_SALES),
    });
    const scan = addPage(startScan(NOW_ISO, s), page1.offers, null);
    const snap = finishScan(emptySnapshot(MERCHANT), scan, TODAY, NOW_ISO);
    assert.equal(snap.basis, "sales");
    assert.equal(snap.salesSource, "shop");
    assert.deepEqual(snap.items.map((i) => i.offerId), ["FOTEL-OLA"]);
    assert.equal(snap.items[0].revenue, 360_000);
    assert.equal(snap.adsTotal, null);
    assert.equal(snap.salesTotal, 360_000);
  });

  test("the stored list is capped; the rest is counted", () => {
    const byItem: Record<string, { value: number; count: number }> = {};
    const products = [];
    for (let i = 0; i < MAX_ITEMS + 5; i++) {
      byItem[`p-${i}`] = { value: 100 + i, count: 1 };
      products.push(v1Product({ offerId: `P-${i}` }, { title: `Produkt ${i}`, availability: "OUT_OF_STOCK" }));
    }
    const scan = addPage(startScan(NOW_ISO, signals({ ads: { status: "ok", ...WINDOW_ADS, total: 99_999, byItem } })), parseMerchantPage({ products }).offers, null);
    const snap = finishScan(emptySnapshot(MERCHANT), scan, TODAY, NOW_ISO);
    assert.equal(snap.items.length, MAX_ITEMS);
    assert.equal(snap.more, 5);
    assert.equal(snap.items[0].offerId, `P-${MAX_ITEMS + 4}`);
  });

  test("a catalogue past the page cap counts as read (partial)", () => {
    const scan = { ...startScan(NOW_ISO, signals()), pages: MAX_PAGES - 1, pageToken: "tok" };
    const next = addPage(scan, [], "tok-more");
    assert.equal(scanComplete(next), true);
    assert.equal(finishScan(emptySnapshot(MERCHANT), next, TODAY, NOW_ISO).catalog?.partial, true);
  });
});

describe("due, failures, resume", () => {
  const config: MerchantConfig = { merchantId: MERCHANT, savedAt: NOW_ISO, savedBy: null };
  const ok = (over: Partial<MerchantSnapshot> = {}): MerchantSnapshot => ({
    ...emptySnapshot(MERCHANT),
    access: "ok",
    triedAt: NOW_ISO,
    checkedAt: NOW_ISO,
    ...over,
  });

  test("no config: never; new or changed id: now; scan in progress: now", () => {
    assert.equal(merchantDue(ok(), null, NOW), false);
    assert.equal(merchantDue(null, config, NOW), true);
    assert.equal(merchantDue(ok({ merchantId: "1112223334" }), config, NOW), true);
    assert.equal(merchantDue(ok({ scan: startScan(NOW_ISO, signals()) }), config, NOW), true);
  });

  test("a finished scan waits SCAN_EVERY_MS; a failed access RETRY_ACCESS_MS", () => {
    assert.equal(merchantDue(ok(), config, NOW + SCAN_EVERY_MS - 1), false);
    assert.equal(merchantDue(ok(), config, NOW + SCAN_EVERY_MS + 1), true);
    const denied = ok({ access: "denied", checkedAt: null });
    assert.equal(merchantDue(denied, config, NOW + RETRY_ACCESS_MS - 1), false);
    assert.equal(merchantDue(denied, config, NOW + RETRY_ACCESS_MS + 1), true);
  });

  test("an access problem drops the list and the scan; passing trouble keeps them", () => {
    const withData = ok({ items: [{ offerId: "A", title: "A", link: null, outOfStock: true, disapproved: false, topics: [], reasons: [], cost: 1, clicks: 1, revenue: null, units: null }], since: TODAY, scan: { ...startScan(NOW_ISO, signals()), pageToken: "tok" } });
    const denied = recordFailure(withData, classifyMerchantError(403, { error: { status: "PERMISSION_DENIED", message: "no access" } }), NOW_ISO);
    assert.equal(denied.access, "denied");
    assert.equal(denied.accessDetail, "PERMISSION_DENIED: no access");
    assert.deepEqual(denied.items, []);
    assert.equal(denied.since, null);
    assert.equal(denied.scan, null);

    const busy = recordFailure(withData, classifyMerchantError(503, null), NOW_ISO);
    assert.equal(busy.access, "ok");
    assert.equal(busy.items.length, 1);
    assert.ok(busy.scan);
    const token = recordFailure(withData, classifyMerchantError(400, { error: { message: "Invalid page token" } }), NOW_ISO);
    assert.equal(token.scan, null);
    assert.equal(token.items.length, 1);

    assert.equal(recordAccessOk(denied, NOW_ISO).access, "ok");
  });

  test("a scan resumes with its token while young, for the same account", () => {
    const scan = { ...startScan(NOW_ISO, signals()), pages: 2, pageToken: "tok-3" };
    const snap = ok({ scan });
    assert.equal(resumableScan(snap, MERCHANT, NOW + 60_000)?.pageToken, "tok-3");
    assert.equal(resumableScan(snap, MERCHANT, NOW + SCAN_MAX_AGE_MS + 1), null);
    assert.equal(resumableScan(snap, "1112223334", NOW), null);
    assert.equal(resumableScan(ok({ scan: startScan(NOW_ISO, signals()) }), MERCHANT, NOW), null);
  });

  test("stored snapshots: ours read back, others ignored", () => {
    const snap = ok({ basis: "ads" });
    assert.deepEqual(readMerchantSnapshot(JSON.parse(JSON.stringify(snap))), snap);
    assert.equal(readMerchantSnapshot({ v: 2, merchantId: MERCHANT }), null);
    assert.equal(readMerchantSnapshot({ v: 1, merchantId: "x" }), null);
    assert.equal(readMerchantSnapshot(null), null);
  });
});

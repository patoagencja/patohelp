import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  HIGH_ADS_COST,
  MERCHANT_ALERT_ID,
  merchantProductAlert,
  plural,
  roughZl,
  STALE_MS,
  type MerchantAlertInput,
} from "./merchant-products.ts";
import type { MerchantItem, MerchantSnapshot } from "../integrations/merchant-status.ts";

// Fictional shop and products only.
const TODAY = "2026-12-30";
const NOW = Date.parse("2026-12-30T09:00:00Z");
const CHECKED = "2026-12-30T06:15:00.000Z";

// The client copy: no offer ids, links or Google's own words.
const JARGON = /SOFA-|FOTEL-|https?:|Merchant Center \d|offer|SHOPPING_ADS|DISAPPROVED|OUT_OF_STOCK|price_mismatch|ROAS|CTR|CPC/;

function item(over: Partial<MerchantItem> = {}): MerchantItem {
  return {
    offerId: "SOFA-LINA-3",
    title: "Sofa Lina 3-osobowa, szara",
    link: "https://sklep-przyklad.pl/sofa-lina-3?utm_source=feed",
    outOfStock: true,
    disapproved: false,
    topics: [],
    reasons: [],
    cost: 12_040,
    clicks: 34,
    revenue: null,
    units: null,
    ...over,
  };
}

const FOTEL = item({ offerId: "FOTEL-OLA", title: "Fotel Ola", link: "https://sklep-przyklad.pl/fotel-ola", cost: 8_000, clicks: 20 });
const STOLIK = item({ offerId: "STOLIK-IDA", title: "Stolik kawowy Ida", link: null, cost: 3_500, clicks: 9 });
const REJECTED = item({
  offerId: "LAMPA-EWA",
  title: "Lampa stojąca Ewa",
  outOfStock: false,
  disapproved: true,
  topics: ["price"],
  reasons: ["Mismatched value (page crawl) [price]"],
  cost: 2_000,
  clicks: 6,
});

function snap(over: Partial<MerchantSnapshot> = {}): MerchantSnapshot {
  return {
    v: 1,
    merchantId: "5550001234",
    access: "ok",
    accessDetail: null,
    triedAt: CHECKED,
    checkedAt: CHECKED,
    catalog: { products: 1240, outOfStock: 37, disapproved: 4, partial: false },
    basis: "ads",
    adsTotal: 1_000_000,
    salesTotal: null,
    salesSource: null,
    items: [item(), FOTEL, STOLIK],
    more: 0,
    since: "2026-12-28",
    scan: null,
    ...over,
  };
}

const input = (s: MerchantSnapshot | null, over: Partial<MerchantAlertInput> = {}): MerchantAlertInput => ({
  today: TODAY,
  nowMs: NOW,
  snapshot: s,
  shop: true,
  ...over,
});

describe("helpers", () => {
  test("plural", () => {
    assert.equal(plural(1, "produkt", "produkty", "produktów"), "produkt");
    assert.equal(plural(3, "produkt", "produkty", "produktów"), "produkty");
    assert.equal(plural(5, "produkt", "produkty", "produktów"), "produktów");
    assert.equal(plural(12, "produkt", "produkty", "produktów"), "produktów");
    assert.equal(plural(22, "produkt", "produkty", "produktów"), "produkty");
  });

  test("rough amounts", () => {
    assert.equal(roughZl(12_040), "120 zł");
    assert.equal(roughZl(23_540), "240 zł");
    assert.equal(roughZl(4_449), "44 zł");
    assert.equal(roughZl(30), "1 zł");
    assert.equal(roughZl(124_000), "1 250 zł");
  });
});

describe("merchant product alert", () => {
  test("out-of-stock products the ads paid for: plain Polish, top products, cost", () => {
    const a = merchantProductAlert(input(snap()));
    assert.ok(a);
    assert.equal(a.id, MERCHANT_ALERT_ID);
    assert.equal(a.severity, "high");
    assert.equal(a.scope, "client");
    assert.equal(a.scopeLabel, "Merchant Center · Google");
    assert.equal(a.title, "3 produkty z reklam Google są niedostępne");
    assert.equal(a.description, "W ostatnich 7 dniach reklamy tych produktów kosztowały ok. 240 zł.");
    assert.deepEqual(a.list, {
      caption: "Najwięcej kosztowały",
      rows: [
        { name: "Sofa Lina 3-osobowa, szara", note: "brak na stanie", value: "ok. 120 zł" },
        { name: "Fotel Ola", note: "brak na stanie", value: "ok. 80 zł" },
        { name: "Stolik kawowy Ida", note: "brak na stanie", value: "ok. 35 zł" },
      ],
      more: 0,
    });
    assert.match(a.why, /Produktu bez stanu Google nie pokazuje w reklamach/);
    assert.match(a.action, /daj nam znać/);
    assert.equal(a.since, "2026-12-28");
    assert.equal(a.sinceLabel, "od 28.12");
    for (const text of [a.title, a.description, a.why, a.action, ...a.list.rows.map((r) => `${r.name} ${r.note}`)]) {
      assert.doesNotMatch(text, JARGON, text);
    }
  });

  test("the agency note carries ids, links (no query), Google's reasons and the catalogue", () => {
    const a = merchantProductAlert(input(snap({ items: [item(), REJECTED] })));
    assert.ok(a);
    assert.match(a.agencyNote, /^Merchant Center 5550001234: SOFA-LINA-3 „Sofa Lina 3-osobowa, szara” \(brak w magazynie; 120,40 zł, 34 kliknięcia w 7 dni, https:\/\/sklep-przyklad\.pl\/sofa-lina-3\)/);
    assert.match(a.agencyNote, /LAMPA-EWA .*odrzucony w Reklamach produktowych: Mismatched value \(page crawl\) \[price\]/);
    assert.match(a.agencyNote, /Katalog: 1 240 produktów, 37 bez stanu, 4 odrzuconych/);
  });

  test("mixed: out of stock and rejected, with the main reason in words", () => {
    const a = merchantProductAlert(input(snap({ items: [item(), FOTEL, STOLIK, REJECTED, item({ offerId: "PUF-KAI", title: "Puf Kai", cost: 500 })] })));
    assert.ok(a);
    assert.equal(a.title, "5 produktów z reklam Google jest niedostępnych lub odrzuconych");
    assert.equal(a.description, "4 z nich nie ma na stanie, a 1 Google odrzucił. W ostatnich 7 dniach reklamy tych produktów kosztowały ok. 260 zł.");
    assert.equal(a.list.rows.length, 3);
    assert.equal(a.list.more, 2);
    assert.match(a.why, /bez stanu i odrzuconych/);
    // The rejected one, when listed, says why in plain words.
    const b = merchantProductAlert(input(snap({ items: [REJECTED, item()] })));
    assert.equal(b?.list.rows[0].note, "odrzucony przez Google - inna cena niż na stronie");
  });

  test("more products than stored: counts in the title, the split in words", () => {
    const a = merchantProductAlert(input(snap({ items: [item(), REJECTED], more: 10 })));
    assert.ok(a);
    assert.equal(a.title, "12 produktów z reklam Google jest niedostępnych lub odrzuconych");
    assert.match(a.description, /^Części z nich nie ma na stanie, a część Google odrzucił\./);
    assert.equal(a.list.more, 10);
    assert.match(a.agencyNote, /i 10 więcej/);
  });

  test("only rejected, a single product", () => {
    const a = merchantProductAlert(input(snap({ items: [REJECTED], adsTotal: 1_000_000 })));
    assert.ok(a);
    assert.equal(a.title, "Google odrzucił produkt z reklam");
    assert.equal(a.description, "W ostatnich 7 dniach reklamy tego produktu kosztowały ok. 20 zł.");
    assert.deepEqual(a.list, {
      caption: "Produkt",
      rows: [{ name: "Lampa stojąca Ewa", note: "odrzucony przez Google - inna cena niż na stronie", value: "ok. 20 zł" }],
      more: 0,
    });
    assert.equal(a.severity, "medium");
    assert.match(a.why, /^Na ten produkt/);
    assert.match(a.action, /dane produktu/);
  });

  test("a single out-of-stock product", () => {
    const a = merchantProductAlert(input(snap({ items: [item()] })));
    assert.equal(a?.title, "Produkt z reklam Google jest niedostępny");
  });

  test("Ważne by amount or by share; Informacja below both", () => {
    const small = snap({ items: [item({ cost: HIGH_ADS_COST - 1 })], adsTotal: 10_000_000 });
    assert.equal(merchantProductAlert(input(small))?.severity, "medium");
    assert.equal(merchantProductAlert(input({ ...small, items: [item({ cost: HIGH_ADS_COST })] }))?.severity, "high");
    // 5% of a small account's product spend.
    assert.equal(merchantProductAlert(input({ ...small, items: [item({ cost: 600 })], adsTotal: 10_000 }))?.severity, "high");
    assert.equal(merchantProductAlert(input({ ...small, items: [item({ cost: 600 })], adsTotal: 10_000 }))?.changePct, 6);
  });

  test("sales fallback: products that sell, said as an ads matter", () => {
    const sold = (over: Partial<MerchantItem>) => item({ cost: null, clicks: null, ...over });
    const a = merchantProductAlert(
      input(
        snap({
          basis: "sales",
          adsTotal: null,
          salesTotal: 5_000_000,
          salesSource: "shop",
          items: [sold({ revenue: 379_800, units: 2 }), sold({ offerId: "FOTEL-OLA", title: "Fotel Ola", revenue: 120_000, units: 1 })],
        })
      )
    );
    assert.ok(a);
    assert.equal(a.title, "2 produkty, które się sprzedają, są niedostępne");
    assert.equal(
      a.description,
      "Nie ma ich na stanie w Merchant Center, więc reklamy Google ich nie pokazują. W ostatnich 14 dniach ich sprzedaż wyniosła ok. 5 000 zł."
    );
    assert.equal(a.list.caption, "Najwięcej sprzedaży");
    assert.deepEqual(a.list.rows.map((r) => r.value), ["ok. 3 800 zł", "ok. 1 200 zł"]);
    assert.equal(a.severity, "high");
    assert.match(a.why, /^Te produkty się sprzedają/);
    assert.match(a.agencyNote, /Sprzedaż: dane sklepu/);
    for (const text of [a.title, a.description, a.why, a.action]) assert.doesNotMatch(text, JARGON, text);
  });

  test("sales fallback, one rejected product", () => {
    const a = merchantProductAlert(
      input(snap({ basis: "sales", salesTotal: 10_000_000, items: [{ ...REJECTED, cost: null, clicks: null, revenue: 50_000, units: 1 }] }))
    );
    assert.equal(a?.title, "Google odrzucił produkt, który się sprzedaje");
    assert.equal(a?.description, "Reklamy Google go nie pokazują. W ostatnich 14 dniach jego sprzedaż wyniosła ok. 500 zł.");
    assert.equal(a?.list.rows[0].name, "Lampa stojąca Ewa");
    assert.equal(a?.severity, "medium");
  });

  test("quiet: no snapshot, not a shop, no access, nothing matched, stale scan", () => {
    assert.equal(merchantProductAlert(input(null)), null);
    assert.equal(merchantProductAlert(input(snap(), { shop: false })), null);
    assert.ok(merchantProductAlert(input(snap(), { shop: null })));
    assert.equal(merchantProductAlert(input(snap({ access: "denied" }))), null);
    assert.equal(merchantProductAlert(input(snap({ basis: "none", items: [] }))), null);
    assert.equal(merchantProductAlert(input(snap({ items: [] }))), null);
    assert.equal(merchantProductAlert(input(snap(), { nowMs: Date.parse(CHECKED) + STALE_MS + 1 })), null);
    assert.equal(merchantProductAlert(input(snap({ checkedAt: null }))), null);
  });

  test("a day in the future or missing reads as today", () => {
    assert.equal(merchantProductAlert(input(snap({ since: null })))?.sinceLabel, "od dziś");
    assert.equal(merchantProductAlert(input(snap({ since: "2027-01-05" })))?.since, TODAY);
    assert.equal(merchantProductAlert(input(snap({ since: "2026-12-29" })))?.sinceLabel, "od wczoraj");
  });
});

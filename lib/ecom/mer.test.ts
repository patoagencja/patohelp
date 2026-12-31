import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  buildMerView,
  merApplies,
  merWantsClaims,
  periodDays,
  roundShares,
  sumPlatformClaims,
  GA4_GAP_HINT_SHARE,
  MAX_CLAIM_DAYS,
  MIN_CLAIM_COVERAGE,
  MIN_CLAIM_DAYS,
  MIN_ORDERS_TO_COMPARE,
  MIN_PREV_ORDERS,
  type MerInput,
  type PlatformClaimRow,
  type PlatformClaims,
} from "./mer.ts";

const NBSP = "\u00a0";
const plain = (s: string | null | undefined) => (s ?? "").replaceAll(NBSP, " ");

const kpi = (value: number, previous: number, deltaPercent: number | null = null) => ({ value, previous, deltaPercent });

/** A fictional shop over 30 days: 84 300 zł from 312 orders, 13 500 zł on ads. */
function input(over: Partial<MerInput> = {}): MerInput {
  return {
    shop: true,
    start: "2026-12-01",
    end: "2026-12-30",
    revenue: kpi(8_430_000, 7_100_000, 18.7),
    orders: kpi(312, 280, 11.4),
    // 8 430 000 / 1 350 000 = 6.244 -> the tile's x100 rounding: 624.
    mer: kpi(624, 557, 12.0),
    spend: 1_350_000,
    split: { meta: 900_000, google: 420_000, tiktok: 30_000 },
    comparable: true,
    claims: null,
    ...over,
  };
}

function claims(over: { meta?: Partial<PlatformClaims["meta"]>; google?: Partial<PlatformClaims["google"]> } = {}): PlatformClaims {
  return {
    meta: { spend: 900_000, knownSpend: 900_000, purchases: 190, value: 6_900_000, ...over.meta },
    google: { spend: 420_000, knownSpend: 420_000, purchases: 140.5, value: 4_900_000, ...over.google },
  };
}

describe("engagement clients", () => {
  test("never get a card, whatever numbers come in", () => {
    const view = buildMerView(input({ shop: false, claims: claims() }));
    assert.equal(view, null);
    assert.equal(merApplies(input({ shop: false })), false);
    assert.equal(merWantsClaims(input({ shop: false })), false);
  });

  test("an engagement client's stray GA4 revenue still shows nothing", () => {
    // A lead site with a misfiring purchase tag must not suddenly see
    // "złotówka dała X zł sprzedaży" or a return figure.
    const view = buildMerView(
      input({ shop: false, revenue: kpi(120_000, 0), orders: kpi(3, 0), mer: kpi(9, 0), claims: claims() })
    );
    assert.equal(view, null);
  });
});

describe("MER", () => {
  test("says the tile's number in words, with the change", () => {
    const view = buildMerView(input());
    assert.ok(view);
    assert.equal(view.mer, 6.24);
    assert.equal(plain(view.merText), "6,24 zł");
    assert.equal(plain(view.sentence), "Każda złotówka na reklamy dała 6,24 zł sprzedaży w sklepie.");
    assert.deepEqual(view.change, { pct: 12, text: "o 12% więcej niż wcześniej", tone: "good" });
    assert.equal(plain(view.previousText), "wcześniej 5,57 zł");
    assert.equal(plain(view.formula), "84 300 zł sprzedaży ÷ 13 500 zł na wszystkie reklamy (Meta, Google i TikTok)");
  });

  test("a lower MER is bad news, a tiny move is flat", () => {
    assert.deepEqual(buildMerView(input({ mer: kpi(500, 600, -16.7) }))?.change, {
      pct: -17,
      text: "o 17% mniej niż wcześniej",
      tone: "bad",
    });
    const flat = buildMerView(input({ mer: kpi(600, 590, 1.7) }));
    assert.equal(flat?.change?.tone, "flat");
    assert.equal(plain(flat?.previousText), "wcześniej 5,90 zł");
    // The same printed figure twice says nothing.
    assert.equal(buildMerView(input({ mer: kpi(600, 600, 0.2) }))?.previousText, null);
  });

  test("no change on a thin or missing baseline (same guard as the tiles)", () => {
    assert.equal(buildMerView(input({ orders: kpi(312, MIN_PREV_ORDERS - 1) }))?.change, null);
    assert.equal(buildMerView(input({ comparable: false }))?.change, null);
    assert.equal(buildMerView(input({ mer: kpi(624, 0, null) }))?.change, null);
    assert.equal(buildMerView(input({ mer: kpi(624, 557, null) }))?.previousText, null);
  });

  test("nothing to divide: no sales or no ad spend hides the card", () => {
    assert.equal(buildMerView(input({ revenue: kpi(0, 0), mer: kpi(0, 0) })), null);
    assert.equal(buildMerView(input({ spend: 0, mer: kpi(0, 0) })), null);
  });

  test("one platform's spend is named without 'wszystkie'", () => {
    const view = buildMerView(input({ split: { meta: 1_350_000, google: 0, tiktok: 0 } }));
    assert.equal(plain(view?.formula), "84 300 zł sprzedaży ÷ 13 500 zł na reklamy (Meta)");
  });
});

describe("Co mówią platformy, a co sklep", () => {
  test("by value: Meta + Google claim more than the shop sold", () => {
    const view = buildMerView(input({ claims: claims() }));
    const c = view?.claims;
    assert.ok(c);
    assert.equal(c.basis, "sales");
    // 69 000 + 49 000 = 118 000 zł of 84 300 zł.
    assert.equal(c.totalText, "140%");
    assert.deepEqual(
      c.platforms.map((p) => [p.label, p.pctText, plain(p.claimedText)]),
      [
        ["Meta", "82%", "69 000 zł"],
        ["Google", "58%", "49 000 zł"],
      ]
    );
    assert.equal(c.headline, "Meta i Google razem przypisują sobie 140% sprzedaży, którą sklep naprawdę miał.");
    assert.match(c.explain, /^To więcej, niż sklep w ogóle sprzedał\./);
    assert.match(c.explain, /liczą obie/);
    assert.equal(c.decision, "Wyników z paneli Mety i Google nie dodajemy do siebie, a budżet oceniamy po MER.");
    // Each platform's own return next to MER: 69 000 / 9 000 and 49 000 / 4 200.
    assert.equal(
      plain(c.roasLine),
      "W swoich panelach Meta pokazuje zwrot 7,67 zł z każdej złotówki, a Google 11,67 zł. Licząc całą sprzedaż sklepu i wszystkie reklamy, wychodzi 6,24 zł."
    );
    assert.deepEqual(c.caveats, []);
    assert.deepEqual(c.notes, []);
    assert.equal(view?.why, null);
  });

  test("under 100% still says plainly that the same order counts twice", () => {
    const c = buildMerView(
      input({ claims: claims({ meta: { value: 3_000_000 }, google: { value: 2_000_000 } }) })
    )?.claims;
    assert.ok(c);
    assert.equal(c.totalText, "59%");
    assert.doesNotMatch(c.explain, /więcej, niż sklep/);
    assert.match(c.explain, /liczą obie/);
    assert.match(c.explain, /mniej, niż wychodzi z dodania obu paneli/);
  });

  test("a printed 100% is not 'more than the shop sold'", () => {
    // 50.2% + 50.2% = 100.4% -> "100%".
    const c = buildMerView(
      input({ claims: claims({ meta: { value: 4_231_860 }, google: { value: 4_231_860 } }) })
    )?.claims;
    assert.equal(c?.totalText, "100%");
    assert.doesNotMatch(c?.explain ?? "", /więcej, niż sklep/);
  });

  test("no purchase value: compares counts with the shop's orders", () => {
    const c = buildMerView(input({ claims: claims({ meta: { value: 0 } }) }))?.claims;
    assert.ok(c);
    assert.equal(c.basis, "orders");
    // (190 + 140.5) / 312 = 105.9%.
    assert.equal(c.totalText, "106%");
    assert.equal(c.headline, "Meta i Google razem przypisują sobie 106% zamówień, które sklep naprawdę miał.");
    assert.match(c.explain, /^To więcej zamówień, niż sklep w ogóle miał\./);
    assert.deepEqual(
      c.platforms.map((p) => plain(p.claimedText)),
      ["190 zamówień", "141 zamówień"]
    );
    assert.equal(c.roasLine, null);
    assert.ok(c.notes.some((n) => /liczbę zamówień/.test(n)));
  });

  test("neither value nor purchases known: MER alone", () => {
    const unknown = claims({ meta: { knownSpend: 0 }, google: { knownSpend: 0 } });
    const view = buildMerView(input({ claims: unknown }));
    assert.ok(view);
    assert.equal(view.claims, null);
    assert.equal(view.claimsNote, null);
    // MER alone still says why it, and not the platforms' return, counts.
    assert.match(view.why ?? "", /każda z nich liczy u siebie także zamówienia/);
    // Platforms that track no purchases at all: a tracking question, not this card's.
    const none = claims({ meta: { purchases: 0, value: 0 }, google: { purchases: 0, value: 0 } });
    assert.equal(buildMerView(input({ claims: none }))?.claims, null);
  });

  test("a platform with patchy purchase data is left out, and the card says so", () => {
    const c = buildMerView(
      input({ claims: claims({ google: { knownSpend: Math.floor(420_000 * (MIN_CLAIM_COVERAGE - 0.01)) } }) })
    )?.claims;
    assert.ok(c);
    assert.deepEqual(
      c.platforms.map((p) => p.key),
      ["meta"]
    );
    assert.equal(c.headline, "Meta przypisuje sobie 82% sprzedaży, którą sklep naprawdę miał.");
    assert.match(c.decision, /nie po wyniku z panelu Mety/);
    // Shown with the headline, not tucked away: "Meta 82%" alone would understate it.
    assert.deepEqual(c.caveats, ["Dla Google nie mamy zakupów za cały ten okres, więc porównujemy tylko Metę."]);
    assert.match(c.method, /Meta przypisała swoim reklamom/);
  });

  test("a platform without spend in the period is simply not in it", () => {
    const c = buildMerView(
      input({
        split: { meta: 0, google: 1_350_000, tiktok: 0 },
        claims: claims({ meta: { spend: 0, knownSpend: 0, purchases: 0, value: 0 } }),
      })
    )?.claims;
    assert.deepEqual(
      c?.platforms.map((p) => p.key),
      ["google"]
    );
    assert.deepEqual(c?.caveats, []);
    assert.match(c?.method ?? "", /Google przypisał swoim reklamom/);
  });

  test("claims far over the shop's numbers also point at a GA4 gap", () => {
    const c = buildMerView(
      input({ claims: claims({ meta: { value: 12_000_000 }, google: { value: 6_000_000 } }) })
    )?.claims;
    assert.ok(c && c.total >= GA4_GAP_HINT_SHARE);
    assert.ok(c.caveats.some((n) => /audyt mierzenia/.test(n)));
  });

  test("short, long and thin periods: MER with a reason, and no read", () => {
    const short = input({ start: "2026-12-27", end: "2026-12-30", claims: claims() });
    assert.equal(periodDays(short.start, short.end), 4);
    assert.ok(periodDays(short.start, short.end) < MIN_CLAIM_DAYS);
    assert.equal(merWantsClaims(short), false);
    assert.equal(buildMerView(short)?.claims, null);
    assert.match(buildMerView(short)?.claimsNote ?? "", /od 7 dni/);

    const long = input({ start: "2026-01-01", end: "2026-12-30", claims: claims() });
    assert.ok(periodDays(long.start, long.end) > MAX_CLAIM_DAYS);
    assert.equal(merWantsClaims(long), false);
    assert.equal(buildMerView(long)?.claims, null);
    assert.match(buildMerView(long)?.claimsNote ?? "", /do 3 miesięcy/);

    const thin = input({ orders: kpi(MIN_ORDERS_TO_COMPARE - 1, 20), claims: claims() });
    assert.equal(merWantsClaims(thin), false);
    assert.equal(buildMerView(thin)?.claims, null);
    assert.match(buildMerView(thin)?.claimsNote ?? "", /Za mało zamówień/);

    assert.equal(merWantsClaims(input()), true);
    assert.equal(buildMerView(input())?.claimsNote, null);
  });
});

describe("sumPlatformClaims", () => {
  const row = (over: Partial<PlatformClaimRow>): PlatformClaimRow => ({
    provider: "meta_ads",
    spend: 10_000,
    purchases: null,
    purchaseValue: null,
    purchaseSource: null,
    ...over,
  });

  test("Meta: known when the sync stored purchases; value from major units", () => {
    const c = sumPlatformClaims([
      row({ purchases: 3, purchaseValue: 412.5 }),
      row({ purchases: 0, purchaseValue: 0 }),
      // Synced before the client became a shop: no key yet.
      row({ spend: "5000" }),
    ]);
    assert.deepEqual(c.meta, { spend: 25_000, knownSpend: 20_000, purchases: 3, value: 41_250 });
  });

  test("Google: only PURCHASE-category rows count as claims", () => {
    const c = sumPlatformClaims([
      row({ provider: "google_ads", purchases: 1.4, purchaseValue: 200, purchaseSource: "purchase" }),
      row({ provider: "google_ads", purchases: 2.3, purchaseValue: 100.01, purchaseSource: "purchase" }),
      // Every primary conversion (leads, calls...) - no claim on orders.
      row({ provider: "google_ads", purchases: 9, purchaseValue: 900, purchaseSource: "all_conversions" }),
      row({ provider: "google_ads", purchases: 4, purchaseValue: 50 }),
    ]);
    assert.deepEqual(c.google, { spend: 40_000, knownSpend: 20_000, purchases: 3.7, value: 30_001 });
  });

  test("TikTok and junk values are ignored", () => {
    const c = sumPlatformClaims([
      row({ provider: "tiktok_ads", purchases: 5, purchaseValue: 99 }),
      row({ purchases: "x", purchaseValue: 10 }),
      row({ purchases: -2, purchaseValue: -10, spend: -5 }),
    ]);
    assert.equal(c.meta.spend, 10_000);
    assert.equal(c.meta.knownSpend, 0);
    assert.equal(c.meta.purchases, 0);
    assert.equal(c.meta.value, 0);
    assert.deepEqual(c.google, { spend: 0, knownSpend: 0, purchases: 0, value: 0 });
  });
});

describe("roundShares", () => {
  test("parts add up to the printed total", () => {
    // 81.5 + 58.5 = 140: plain rounding would print 82 + 59 = 141.
    assert.deepEqual(roundShares([0.815, 0.585]), { parts: [82, 58], total: 140 });
    assert.deepEqual(roundShares([0.334, 0.334]), { parts: [34, 33], total: 67 });
    assert.deepEqual(roundShares([0.5]), { parts: [50], total: 50 });
  });
});

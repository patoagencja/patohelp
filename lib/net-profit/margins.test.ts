import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildMarginIndex,
  dayMixes,
  marginFor,
  matchKey,
  matchSummary,
  MAX_RULES,
  parseMarginPct,
  parseMarginsCsv,
  templateCsv,
  validateRules,
} from "./margins.ts";

test("margin values: plain, with %, decimal comma, spreadsheet fractions", () => {
  assert.deepEqual(parseMarginPct("45"), { ok: true, pct: 45 });
  assert.deepEqual(parseMarginPct("45,5 %"), { ok: true, pct: 45.5 });
  assert.deepEqual(parseMarginPct("38.25%"), { ok: true, pct: 38.25 });
  // A percent-formatted cell exported as a fraction.
  assert.deepEqual(parseMarginPct("0,45"), { ok: true, pct: 45 });
  // With the sign it means what it says.
  assert.deepEqual(parseMarginPct("0,5%"), { ok: true, pct: 0.5 });
  assert.deepEqual(parseMarginPct("0"), { ok: true, pct: 0 });
  assert.deepEqual(parseMarginPct("100"), { ok: true, pct: 100 });
  assert.equal(parseMarginPct("140").ok, false);
  assert.equal(parseMarginPct("-5").ok, false);
  assert.equal(parseMarginPct("abc").ok, false);
  assert.equal(parseMarginPct("4 5").ok, true); // grouping spaces are dropped
});

test("match keys ignore case, extra spaces and Unicode composition", () => {
  assert.equal(matchKey("  Film   od MIKOŁAJA "), "film od mikołaja");
  // "ł" is atomic, but "ó" decomposed (o + combining acute) must meet the composed one.
  assert.equal(matchKey("Kso\u0301z\u0307ka"), matchKey("Ksóżka"));
});

test("a semicolon file with Polish headers parses into product rules", () => {
  const csv = "Produkt;Marża (%)\nFilm od Mikołaja;62\nList od Mikołaja;55,5\n\n";
  const p = parseMarginsCsv(csv);
  assert.equal(p.ok, true);
  assert.deepEqual(p.columns, ["product", "margin"]);
  assert.equal(p.rows, 2);
  assert.deepEqual(p.rules, [
    { product: "Film od Mikołaja", marginPct: 62 },
    { product: "List od Mikołaja", marginPct: 55.5 },
  ]);
  assert.deepEqual(p.errors, []);
});

test("comma files, quotes, BOM, any column order, sku and category columns", () => {
  const csv = '\uFEFFmarza,kategoria,sku,nazwa\n"41,5",Kartki,KR-1,"Kartka ""Zima"""\n30,Kubki,,\n';
  const p = parseMarginsCsv(csv);
  assert.equal(p.ok, true);
  assert.deepEqual(p.columns, ["margin", "category", "sku", "product"]);
  assert.deepEqual(p.rules, [
    { product: 'Kartka "Zima"', sku: "KR-1", category: "Kartki", marginPct: 41.5 },
    { category: "Kubki", marginPct: 30 },
  ]);
});

test("bad rows are listed with their line and left out; good rows stay", () => {
  const csv = [
    "produkt;marza",
    "Film od Mikołaja;62",
    "List od Mikołaja;",
    ";40",
    "Kalendarz;140",
    "Brelok;dużo",
    `${"X".repeat(81)};40`,
    "Film od Mikołaja;50",
    "film od mikołaja ;62",
  ].join("\n");
  const p = parseMarginsCsv(csv);
  assert.equal(p.ok, true);
  assert.deepEqual(p.rules, [{ product: "Film od Mikołaja", marginPct: 62 }]);
  assert.deepEqual(
    p.errors.map((e) => e.line),
    [3, 4, 5, 6, 7, 8]
  );
  assert.match(p.errors[0].message, /brak marży/);
  assert.match(p.errors[1].message, /brak produktu, SKU i kategorii/);
  assert.match(p.errors[2].message, /od 0 do 100/);
  assert.match(p.errors[3].message, /nie liczba/);
  assert.match(p.errors[4].message, /81 znaków/);
  // A contradicting repeat names the first line; an identical one (line 9) is folded silently.
  assert.match(p.errors[5].message, /wierszu 2 \(z marżą 62%\)/);
});

test("a decimal comma in a comma file is caught, not misread", () => {
  const p = parseMarginsCsv("produkt,marza\nKubek,45,5\nTalerz,30\n");
  assert.equal(p.ok, true);
  assert.deepEqual(p.rules, [{ product: "Talerz", marginPct: 30 }]);
  assert.equal(p.errors[0].line, 2);
  assert.match(p.errors[0].message, /cudzysłów/);
});

test("files that can't be used at all say why", () => {
  assert.equal(parseMarginsCsv("").error, "Plik jest pusty.");
  assert.match(parseMarginsCsv("a;b\n1;2").error ?? "", /Nie widzę nagłówka/);
  assert.match(parseMarginsCsv("produkt;cena\nKubek;20").error ?? "", /Brak kolumny „marza”/);
  assert.match(parseMarginsCsv("marza\n40").error ?? "", /produkt/);
  assert.match(parseMarginsCsv("produkt;marza;nazwa\nA;1;B").error ?? "", /dwa razy/);
  assert.match(parseMarginsCsv("produkt;marza\n").error ?? "", /tylko nagłówek/);
  const allBad = parseMarginsCsv("produkt;marza\nA;x\nB;200");
  assert.equal(allBad.ok, false);
  assert.equal(allBad.errors.length, 2);
  const big = ["produkt;marza", ...Array.from({ length: MAX_RULES + 1 }, (_, i) => `P${i};40`)].join("\n");
  assert.match(parseMarginsCsv(big).error ?? "", /mieści się 5000/);
});

test("category rows: margin by category, products mapped to it, warnings for loose ends", () => {
  const csv = [
    "produkt;kategoria;marza",
    ";Kartki;35",
    "Kartka Zima;Kartki;",
    "Kartka Lato;Kartki;48",
    ";Kubki;30",
    "Brelok;Breloki;",
  ].join("\n");
  const p = parseMarginsCsv(csv);
  assert.equal(p.ok, true);
  assert.equal(p.errors.length, 0);
  assert.equal(p.warnings.length, 2);
  assert.match(p.warnings[0], /„Breloki” nie ma marży/);
  assert.match(p.warnings[1], /„Kubki”/);

  const index = buildMarginIndex(p.rules);
  assert.deepEqual(marginFor(index, "kartka zima"), { marginPct: 35, via: "category" });
  // Its own margin beats its category's.
  assert.deepEqual(marginFor(index, "Kartka Lato"), { marginPct: 48, via: "product" });
  assert.equal(marginFor(index, "Brelok"), null);
  assert.equal(marginFor(index, "Kubek"), null);
});

test("a SKU matches when the shop sends the code as the product name", () => {
  const index = buildMarginIndex([
    { sku: "KAL-2027", marginPct: 52 },
    { product: "Kalendarz 2027", sku: "KAL-27B", marginPct: 40 },
  ]);
  assert.deepEqual(marginFor(index, "kal-2027"), { marginPct: 52, via: "sku" });
  assert.deepEqual(marginFor(index, "Kalendarz 2027"), { marginPct: 40, via: "product" });
  assert.deepEqual(marginFor(index, "KAL-27B"), { marginPct: 40, via: "sku" });
  assert.equal(marginFor(index, ""), null);
});

test("the server re-check accepts what the parser produced and refuses tampering", () => {
  const p = parseMarginsCsv("produkt;kategoria;marza\nA;K;\n;K;30\nB;;45");
  const ok = validateRules(p.rules);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.ok && ok.rules, p.rules);

  assert.equal(validateRules([]).ok, false);
  assert.match((validateRules([{ product: "A", marginPct: 101 }]) as { error: string }).error, /od 0 do 100/);
  assert.match((validateRules([{ product: "A", marginPct: null }]) as { error: string }).error, /brak marży/);
  assert.match((validateRules([{ product: 5, marginPct: 40 }]) as { error: string }).error, /nieprawidłowe dane/);
  assert.match((validateRules([null]) as { error: string }).error, /nieprawidłowe dane/);
  assert.match(
    (validateRules([{ product: "A", marginPct: 40 }, { product: "a ", marginPct: 41 }]) as { error: string }).error,
    /Marża nr 2: produkt „a” był już w wierszu 1/
  );
  assert.equal(validateRules(Array.from({ length: MAX_RULES + 1 }, (_, i) => ({ product: `P${i}`, marginPct: 1 }))).ok, false);
});

test("day mixes: revenue and profit of products with a margin from the file", () => {
  const index = buildMarginIndex([
    { product: "Film od Mikołaja", marginPct: 60 },
    { product: "List od Mikołaja", marginPct: 50 },
  ]);
  const rows = [
    { date: "2026-12-01", product: "Film od Mikołaja", revenue: 100_00 },
    { date: "2026-12-01", product: "Film od Mikołaja", revenue: 50_00 }, // another market
    { date: "2026-12-01", product: "List od Mikołaja", revenue: 20_00 },
    { date: "2026-12-01", product: "Kartka", revenue: 30_00 },
    { date: "2026-12-02", product: "", revenue: 500_00 }, // a day without a split
    { date: "2026-12-03", product: "Kartka", revenue: 10_00 },
  ];
  const mix = dayMixes(rows, index);
  assert.deepEqual(Object.keys(mix), ["2026-12-01"]);
  assert.equal(mix["2026-12-01"].ruledRevenue, 170_00);
  assert.equal(mix["2026-12-01"].ruledProfit, 150_00 * 0.6 + 20_00 * 0.5);
  assert.deepEqual(dayMixes(rows, buildMarginIndex([])), {});
});

test("match summary: coverage by count and revenue, unmatched products first by revenue", () => {
  const index = buildMarginIndex([{ product: "Film od Mikołaja", marginPct: 60 }]);
  const rows = [
    { date: "2026-12-01", product: "Film od Mikołaja", revenue: 300_00 },
    { date: "2026-12-01", product: "Kartka", revenue: 50_00 },
    { date: "2026-12-02", product: "Brelok", revenue: 80_00 },
    { date: "2026-12-02", product: "film od mikołaja", revenue: 100_00 },
    { date: "2026-12-03", product: "", revenue: 999_00 },
  ];
  const s = matchSummary(rows, index);
  assert.equal(s.detailDays, 2);
  assert.equal(s.totalDays, 3);
  assert.equal(s.productCount, 3);
  assert.equal(s.matchedCount, 1);
  assert.equal(s.productRevenue, 530_00);
  assert.equal(s.matchedRevenue, 400_00);
  assert.deepEqual(
    s.unmatched.map((p) => p.name),
    ["Brelok", "Kartka"]
  );
  assert.deepEqual(s.top[0], { name: "Film od Mikołaja", revenue: 400_00, marginPct: 60, via: "product" });
});

test("the template lists the shop's products, quoting names that need it", () => {
  assert.equal(templateCsv(["Kubek", 'Kartka "Zima"; duża']), 'produkt;marza\r\nKubek;\r\n"Kartka ""Zima""; duża";\r\n');
  const blank = templateCsv([]);
  assert.match(blank, /^produkt;marza\r\nPrzykładowy produkt;45/);
  // And it reads back (an empty margin is a "brak marży" row, nothing else).
  const back = parseMarginsCsv(templateCsv(["Kubek"]).replace("Kubek;", "Kubek;40"));
  assert.deepEqual(back.rules, [{ product: "Kubek", marginPct: 40 }]);
});

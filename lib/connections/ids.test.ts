import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assetKey,
  displayAssetId,
  formatGoogleCustomerId,
  isConnectionProvider,
  MAX_TYPED_IDS,
  normalizeGa4PropertyId,
  normalizeGoogleCustomerId,
  normalizeMetaAccountId,
  parseAssetIds,
} from "./ids.ts";

test("Meta ad account ids keep one act_ form whatever was typed", () => {
  assert.equal(normalizeMetaAccountId("act_1234567890"), "act_1234567890");
  assert.equal(normalizeMetaAccountId(" 1234567890 "), "act_1234567890");
  assert.equal(normalizeMetaAccountId("ACT_1234567890"), "act_1234567890");
  assert.equal(normalizeMetaAccountId("act_12ab"), null);
  assert.equal(normalizeMetaAccountId("123"), null);
  assert.equal(normalizeMetaAccountId(""), null);
});

test("Google customer ids are 10 digits, dashes optional, printed with dashes", () => {
  assert.equal(normalizeGoogleCustomerId("123-456-7890"), "1234567890");
  assert.equal(normalizeGoogleCustomerId("1234567890"), "1234567890");
  assert.equal(normalizeGoogleCustomerId("123 456 7890"), "1234567890");
  assert.equal(normalizeGoogleCustomerId("123-456-789"), null);
  assert.equal(normalizeGoogleCustomerId("12345678901"), null);
  assert.equal(formatGoogleCustomerId("1234567890"), "123-456-7890");
  assert.equal(formatGoogleCustomerId("123-456-7890"), "123-456-7890");
  assert.equal(formatGoogleCustomerId("12345"), "12345");
});

test("GA4 property ids accept the properties/ prefix and refuse measurement ids", () => {
  assert.equal(normalizeGa4PropertyId("312345678"), "312345678");
  assert.equal(normalizeGa4PropertyId("properties/312345678"), "312345678");
  assert.equal(normalizeGa4PropertyId("G-ABC123XYZ"), null);
  assert.equal(normalizeGa4PropertyId("12"), null);
});

test("asset keys match across stored formats", () => {
  assert.equal(assetKey("act_123"), assetKey("123"));
  assert.equal(assetKey("123-456-7890"), assetKey("1234567890"));
  assert.notEqual(assetKey("act_123"), assetKey("1234"));
  assert.equal(assetKey(null), "");
});

test("display ids look the way each platform prints them", () => {
  assert.equal(displayAssetId("google_ads", "1234567890"), "123-456-7890");
  assert.equal(displayAssetId("meta_ads", "1234567890"), "act_1234567890");
  assert.equal(displayAssetId("ga4", "312345678"), "312345678");
});

test("a pasted list splits on commas, semicolons and whitespace, deduplicated", () => {
  const parsed = parseAssetIds("google_ads", "123-456-7890, 1234567890;\n987-654-3210  nope");
  assert.deepEqual(parsed.ids, ["1234567890", "9876543210"]);
  assert.deepEqual(parsed.invalid, ["nope"]);
  assert.equal(parsed.tooMany, false);
});

test("more ids than one check takes are cut and flagged", () => {
  const many = Array.from({ length: MAX_TYPED_IDS + 3 }, (_, i) => String(312345000 + i)).join(" ");
  const parsed = parseAssetIds("ga4", many);
  assert.equal(parsed.ids.length, MAX_TYPED_IDS);
  assert.equal(parsed.tooMany, true);
});

test("only the three connection providers are accepted", () => {
  assert.equal(isConnectionProvider("meta_ads"), true);
  assert.equal(isConnectionProvider("ga4"), true);
  assert.equal(isConnectionProvider("tiktok_ads"), false);
  assert.equal(isConnectionProvider(undefined), false);
});

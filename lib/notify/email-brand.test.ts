import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_EMAIL_BRAND, brandHeaderRows, emailBrand, emailLogoUrl } from "./email-brand.ts";

const tone = { fill: "#0E7490", onFill: "#ffffff", text: "#0e7490", deep: "#16282D", onDeep: "#f6fafb" };

test("an e-mail logo is https and not SVG", () => {
  assert.equal(emailLogoUrl("https://cdn.example.pl/logo.png"), "https://cdn.example.pl/logo.png");
  assert.equal(emailLogoUrl("https://cdn.example.pl/logo.svg"), null);
  assert.equal(emailLogoUrl("https://cdn.example.pl/logo.SVG?v=2"), null);
  assert.equal(emailLogoUrl("http://cdn.example.pl/logo.png"), null);
  assert.equal(emailLogoUrl("javascript:alert(1)"), null);
  assert.equal(emailLogoUrl("data:image/png;base64,AAAA"), null);
  assert.equal(emailLogoUrl(null), null);
});

test("emailBrand takes the brand's e-mail tone and drops anything malformed", () => {
  assert.deepEqual(emailBrand("https://x.pl/logo.png", tone), {
    logoUrl: "https://x.pl/logo.png",
    accent: "#0e7490",
    onAccent: "#ffffff",
    link: "#0e7490",
    hero: "#16282d",
    onHero: "#f6fafb",
  });
  assert.deepEqual(emailBrand(null, null), NO_EMAIL_BRAND);
  // A fill without a readable text colour is not used at all.
  assert.equal(emailBrand(null, { ...tone, onFill: "white" }).accent, null);
  assert.equal(emailBrand(null, { ...tone, fill: "red;background:url(x)" }).accent, null);
  // The deep hero band needs both of its colours; the rest still applies.
  const noHero = emailBrand(null, { ...tone, onDeep: "cream" });
  assert.equal(noHero.hero, null);
  assert.equal(noHero.onHero, null);
  assert.equal(noHero.accent, "#0e7490");
  assert.equal(emailBrand(null, { fill: "#0e7490", onFill: "#ffffff", text: "#0e7490" }).hero, null);
});

test("the header rows escape the logo URL and the client name", () => {
  const html = brandHeaderRows(emailBrand('https://x.pl/a"b<c>.png', tone), 'Okna "Łódź" <Co>');
  assert.match(html, /src="https:\/\/x\.pl\/a%22b%3Cc%3E\.png"/);
  assert.match(html, /alt="Okna &quot;Łódź&quot; &lt;Co&gt;"/);
  assert.doesNotMatch(html, /<Co>/);
  // Logo strip, then the 4 px accent line in the brand colour.
  assert.match(html, /background:#0e7490/);
  assert.equal(brandHeaderRows(NO_EMAIL_BRAND, "X"), "");
  // Colour only: just the accent line.
  const line = brandHeaderRows(emailBrand(null, tone), "X");
  assert.doesNotMatch(line, /<img/);
  assert.match(line, /height:4px/);
});

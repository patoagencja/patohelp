import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BUDGET_OPTIONS,
  buildLeadEmail,
  clientIp,
  createThrottle,
  hashIp,
  HONEYPOT_FIELD,
  isBotSubmit,
  leadRow,
  leadValuesFromForm,
  parseLead,
  type LeadValues,
} from "./lead.ts";

const blank: LeadValues = { name: "", email: "", company: "", website: "", budget: "", message: "" };

function form(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

test("only the e-mail is required; empty optional fields become null", () => {
  const r = parseLead({ ...blank, email: "  Jan@Sklep.PL " });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.lead, {
    name: null,
    email: "jan@sklep.pl",
    company: null,
    website: null,
    budget: null,
    message: null,
  });
});

test("a missing or malformed e-mail gets one Polish message", () => {
  const missing = parseLead(blank);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.errors.email, "Podaj adres e-mail\u00a0- na niego odpiszemy.");
  const typo = parseLead({ ...blank, email: "jan@sklep" });
  assert.equal(typo.ok, false);
  if (!typo.ok) assert.match(typo.errors.email ?? "", /niepoprawny/);
});

test("the budget must be one of the options; text fields have limits", () => {
  for (const o of BUDGET_OPTIONS) {
    const r = parseLead({ ...blank, email: "a@b.pl", budget: o.value });
    assert.equal(r.ok && r.lead.budget, o.value);
  }
  const bad = parseLead({ ...blank, email: "a@b.pl", budget: "1 mln" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.errors.budget, "Wybierz budżet z listy.");
  const long = parseLead({ ...blank, email: "a@b.pl", message: "x".repeat(2001), name: "y".repeat(121) });
  assert.equal(long.ok, false);
  if (!long.ok) {
    assert.ok(long.errors.message);
    assert.ok(long.errors.name);
  }
});

test("form values are read as strings and clipped well past their limits", () => {
  const v = leadValuesFromForm(form({ email: "a@b.pl", message: "m".repeat(10_000), unknown: "x" }));
  assert.equal(v.email, "a@b.pl");
  assert.equal(v.name, "");
  assert.equal(v.message.length, 2500);
  assert.equal("unknown" in v, false);
});

test("the trap field marks a bot", () => {
  assert.equal(isBotSubmit(form({ email: "a@b.pl" })), false);
  assert.equal(isBotSubmit(form({ email: "a@b.pl", [HONEYPOT_FIELD]: "" })), false);
  assert.equal(isBotSubmit(form({ email: "a@b.pl", [HONEYPOT_FIELD]: "http://spam" })), true);
});

test("the throttle allows max hits per window, per key", () => {
  const t = createThrottle(3, 60_000);
  assert.equal(t.hit("1.1.1.1", 0), false);
  assert.equal(t.hit("1.1.1.1", 1_000), false);
  assert.equal(t.hit("1.1.1.1", 2_000), false);
  assert.equal(t.hit("1.1.1.1", 3_000), true);
  assert.equal(t.hit("2.2.2.2", 3_000), false, "another address has its own budget");
  assert.equal(t.hit("1.1.1.1", 60_500), false, "the first hit left the window");
});

test("the throttle forgets the least recently seen keys past its cap", () => {
  const t = createThrottle(1, 60_000, 2);
  assert.equal(t.hit("a", 0), false);
  assert.equal(t.hit("b", 0), false);
  assert.equal(t.hit("c", 0), false); // "a" is dropped
  assert.equal(t.hit("a", 1), false, "a dropped key starts over");
  assert.equal(t.hit("c", 1), true);
});

test("the client address is the first forwarded hop; only its salted hash is kept", () => {
  assert.equal(clientIp("203.0.113.7, 10.0.0.1", null), "203.0.113.7");
  assert.equal(clientIp(null, " 198.51.100.2 "), "198.51.100.2");
  assert.equal(clientIp(null, null), "unknown");
  const h = hashIp("203.0.113.7", "salt");
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.notEqual(h, hashIp("203.0.113.7", "other"));
  assert.equal(h.includes("203"), false);
});

test("the stored row maps the fields and clips the user agent", () => {
  const r = parseLead({ ...blank, email: "a@b.pl", budget: "10-50k", company: "Sklep" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const row = leadRow(r.lead, { ipHash: "h", userAgent: "u".repeat(1000) });
  assert.equal(row.ad_budget, "10-50k");
  assert.equal(row.company, "Sklep");
  assert.equal(row.ip_hash, "h");
  assert.equal(row.user_agent?.length, 400);
  assert.equal("ip" in row, false);
});

test("the e-mail escapes every visitor value and keeps the subject on one line", () => {
  const r = parseLead({
    ...blank,
    email: "jan@sklep.pl",
    company: 'Sklep <b>"Ala"</b>\r\nBcc: x@y.pl',
    message: "<script>alert(1)</script>",
    budget: "50-200k",
  });
  assert.ok(r.ok);
  if (!r.ok) return;
  const mail = buildLeadEmail(r.lead, "11.12.2026, 10:15");
  assert.equal(/[\r\n]/.test(mail.subject), false);
  assert.ok(mail.subject.startsWith("Kaleido: prośba o rozmowę - Sklep"));
  assert.equal(mail.html.includes("<script>"), false);
  assert.equal(mail.html.includes("<b>"), false);
  assert.ok(mail.html.includes("&lt;script&gt;"));
  assert.ok(mail.html.includes('href="mailto:jan@sklep.pl"'));
  assert.ok(mail.text.includes("Budżet reklamowy / mies.: 50–200 tys. zł"));
  assert.ok(mail.text.includes("Adres strony: -"));
});

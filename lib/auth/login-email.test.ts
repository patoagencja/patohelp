import assert from "node:assert/strict";
import { test } from "node:test";

import { buildLoginEmail } from "./login-email.ts";

test("a requested login link keeps its wording", () => {
  const mail = buildLoginEmail({ link: "https://app.example/auth/callback?token_hash=x&type=magiclink", email: "a@b.pl" });
  assert.equal(mail.subject, "Twój link do panelu Kaleido");
  assert.match(mail.html, /Zaloguj się jednym kliknięciem/);
  assert.doesNotMatch(mail.text, /Link wygasł\?/);
});

test("an invitation names the client and says where a fresh link comes from", () => {
  const mail = buildLoginEmail({
    link: "https://app.example/auth/callback?token_hash=x&type=invite",
    email: "jan@dre.pl",
    invite: { clientName: "Okna <Łódź> & Co", loginUrl: "https://app.example/login" },
  });
  assert.equal(mail.subject, "Zaproszenie do panelu Kaleido - Okna <Łódź> & Co");
  // Escaped in HTML (title, intro), plain in the text part.
  assert.match(mail.html, /Okna &lt;Łódź&gt; &amp; Co/);
  assert.doesNotMatch(mail.html, /Okna <Łódź>/);
  assert.match(mail.text, /panelu Okna <Łódź> & Co/);
  assert.match(mail.text, /https:\/\/app\.example\/login/);
  assert.match(mail.html, /type=invite/);
});

test("an invitation with the client's brand wears their logo and colour, escaped", () => {
  const mail = buildLoginEmail({
    link: "https://app.example/auth/callback?token_hash=x&type=invite",
    email: "jan@sunew.pl",
    invite: {
      clientName: "Sunew <shop>",
      loginUrl: "https://app.example/login",
      brand: { logoUrl: "https://cdn.sunew.example/logo.png", accent: "#E30613", onAccent: "#ffffff", link: "#c00510" },
    },
  });
  assert.equal(mail.subject, "Zaproszenie do panelu wyników Sunew <shop>");
  assert.match(mail.html, /<img src="https:\/\/cdn\.sunew\.example\/logo\.png" alt="Sunew &lt;shop&gt;"/);
  assert.match(mail.html, /background:#e30613/);
  assert.match(mail.html, /color:#c00510/);
  assert.doesNotMatch(mail.html, /<shop>/);
  // The small product line stays.
  assert.match(mail.html, /Kaleido · przygotowane przez patoagencja/);
});

test("a malformed brand falls back to the Kaleido invitation", () => {
  const mail = buildLoginEmail({
    link: "https://app.example/auth/callback?token_hash=x&type=invite",
    email: "jan@sunew.pl",
    invite: {
      clientName: "Sunew",
      loginUrl: "https://app.example/login",
      brand: { logoUrl: "javascript:alert(1)", accent: "red", onAccent: "#ffffff", link: "url(x)" },
    },
  });
  assert.equal(mail.subject, "Zaproszenie do panelu Kaleido - Sunew");
  assert.doesNotMatch(mail.html, /javascript:/);
  assert.doesNotMatch(mail.html, /url\(x\)/);
  assert.match(mail.html, /background:#16171a/);
});

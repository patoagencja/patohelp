import { test } from "node:test";
import assert from "node:assert/strict";

import {
  accessLostEmail,
  agencyAssignEmail,
  agencyFyiEmail,
  agencyRecipients,
  clientAttachedEmail,
  clientRecipients,
  confirmedLosses,
  LOSS_CONFIRM_MS,
  missingSelected,
  normalizeEmail,
  onDomain,
  plAddresses,
  reminderDue,
  sameLosses,
  updateLosses,
  withinSendingHours,
} from "./reminders.ts";

const SHARE = "link.patoagencja.com";
const AGENCY = ["patoagencja.com"];

test("a selected account missing from the identity's listing is a loss; Meta shares make it the agency's", () => {
  const selected = [
    { id: "act_111", name: "DRE" },
    { id: "act_222", name: "DRE 2025" },
    { id: "act_333", name: null },
    { id: "act_111", name: "DRE (dup)" },
  ];
  const visible = new Set(["111"]);
  assert.deepEqual(missingSelected(selected, visible, new Set(["333"])), [
    { key: "222", id: "act_222", name: "DRE 2025", cause: "client" },
    { key: "333", id: "act_333", name: null, cause: "agency" },
  ]);
  // Unknown shares: the client is asked.
  assert.deepEqual(
    missingSelected(selected, visible, null).map((m) => m.cause),
    ["client", "client"]
  );
});

test("loss state keeps the first-seen time and drops what came back", () => {
  const first = updateLosses(undefined, [{ key: "222", name: "DRE 2025", cause: "client" }], "2026-12-30T08:00:00Z");
  assert.deepEqual(first, { "222": { name: "DRE 2025", since: "2026-12-30T08:00:00Z", cause: "client" } });
  const later = updateLosses(
    first,
    [
      { key: "222", name: null, cause: "client" },
      { key: "444", name: "Nowe", cause: "agency" },
    ],
    "2026-12-30T08:30:00Z"
  );
  assert.deepEqual(later, {
    "222": { name: "DRE 2025", since: "2026-12-30T08:00:00Z", cause: "client" },
    "444": { name: "Nowe", since: "2026-12-30T08:30:00Z", cause: "agency" },
  });
  assert.deepEqual(updateLosses(later, [], "2026-12-30T09:00:00Z"), {});
  assert.equal(sameLosses(first, { ...first }), true);
  assert.equal(sameLosses(first, later), false);
  assert.equal(sameLosses(undefined, {}), true);
});

test("only a loss seen for an hour is confirmed", () => {
  const now = Date.parse("2026-12-30T10:00:00Z");
  const losses = {
    a: { name: "A", since: new Date(now - LOSS_CONFIRM_MS).toISOString(), cause: "client" as const },
    b: { name: "B", since: new Date(now - 10 * 60_000).toISOString(), cause: "client" as const },
    c: { name: "C", since: "garbage", cause: "client" as const },
  };
  assert.deepEqual(confirmedLosses(losses, now).map((l) => l.key), ["a"]);
  assert.deepEqual(confirmedLosses(undefined, now), []);
});

test("at most one reminder per three days", () => {
  assert.equal(reminderDue(null, "2026-12-30"), true);
  assert.equal(reminderDue("2026-12-30", "2026-12-30"), false);
  assert.equal(reminderDue("2026-12-28", "2026-12-30"), false);
  assert.equal(reminderDue("2026-12-27", "2026-12-30"), true);
  assert.equal(reminderDue("2026-12-31", "2027-01-03"), true);
});

test("e-mails go out only inside the notification hours", () => {
  assert.equal(withinSendingHours(7), false);
  assert.equal(withinSendingHours(8), true);
  assert.equal(withinSendingHours(19), true);
  assert.equal(withinSendingHours(20), false);
  assert.equal(withinSendingHours(3, 0, 24), true);
  assert.equal(withinSendingHours(3, 10, 10), true);
});

test("domains match exactly or as a subdomain", () => {
  assert.equal(onDomain("jan@patoagencja.com", AGENCY), true);
  assert.equal(onDomain("x@link.patoagencja.com", AGENCY), true);
  assert.equal(onDomain("jan@notpatoagencja.com", AGENCY), false);
  assert.equal(onDomain("broken", AGENCY), false);
  assert.equal(normalizeEmail("  Jan@DRE.pl "), "jan@dre.pl");
  assert.equal(normalizeEmail("nope"), null);
  assert.equal(normalizeEmail(42), null);
});

test("client recipients: notification lists plus client users, never link accounts or agency mailboxes", () => {
  const out = clientRecipients({
    lists: [
      ["marketing@dre.pl", "Ania@patoagencja.com", "bad address"],
      ["MARKETING@dre.pl", "szef@dre.pl"],
    ],
    users: [
      { email: "jan@dre.pl", role: "client" },
      { email: "abc123@link.patoagencja.com", role: "client" },
      { email: "freelancer@gmail.com", role: "member" },
      { email: "ola@patoagencja.com", role: "admin" },
    ],
    agencyDomains: AGENCY,
    shareDomain: SHARE,
  });
  assert.deepEqual(out, ["marketing@dre.pl", "szef@dre.pl", "jan@dre.pl"]);
});

test("client recipients are capped", () => {
  const many = Array.from({ length: 30 }, (_, i) => `p${i}@dre.pl`);
  assert.equal(clientRecipients({ lists: [many], users: [], agencyDomains: AGENCY, shareDomain: SHARE, max: 5 }).length, 5);
});

test("agency recipients: the configured list first, else agency mailboxes from the client's lists", () => {
  assert.deepEqual(
    agencyRecipients({ configured: ["ops@patoagencja.com", "x"], lists: [["ania@patoagencja.com"]], agencyDomains: AGENCY }),
    ["ops@patoagencja.com"]
  );
  assert.deepEqual(
    agencyRecipients({ configured: [], lists: [["marketing@dre.pl", "Ania@patoagencja.com"]], agencyDomains: AGENCY }),
    ["ania@patoagencja.com"]
  );
  assert.deepEqual(agencyRecipients({ configured: [], lists: [["marketing@dre.pl"]], agencyDomains: AGENCY }), []);
});

test("the client's e-mail names the account and how to add it back", () => {
  const mail = accessLostEmail({
    clientName: "DRE",
    providerLabel: "Google Analytics 4",
    assets: [{ name: "dre.pl", id: "312345678" }],
    regrant: "dodajcie ponownie adres kaleido@proj.iam.gserviceaccount.com jako Czytelnika",
    steps: ["Krok 1", "Krok <2>"],
    panelUrl: "https://dashboard.example.com/dre/polaczenia",
  });
  assert.equal(mail.subject, "Kaleido stracił dostęp do Waszego konta Google Analytics 4 – DRE");
  assert.match(
    mail.text,
    /Kaleido stracił dostęp do Waszego konta „dre\.pl” \(312345678\) – dodajcie ponownie adres kaleido@proj\.iam\.gserviceaccount\.com jako Czytelnika/
  );
  assert.match(mail.text, /1\. Krok 1\n2\. Krok <2>/);
  assert.match(mail.text, /https:\/\/dashboard\.example\.com\/dre\/polaczenia/);
  // HTML is escaped.
  assert.match(mail.html, /Krok &lt;2&gt;/);
  assert.doesNotMatch(mail.html, /Krok <2>/);
});

test("several lost accounts read in the plural", () => {
  const mail = accessLostEmail({
    clientName: "DRE",
    providerLabel: "Meta Ads",
    assets: [
      { name: "A", id: "act_1" },
      { name: null, id: "act_2" },
    ],
    regrant: "dodajcie ponownie naszą firmę jako partnera",
    steps: [],
    panelUrl: null,
  });
  assert.match(mail.subject, /Waszych kont Meta Ads/);
  assert.match(mail.text, /„A” \(act_1\), act_2/);
  assert.doesNotMatch(mail.text, /Zobacz połączenia/);
});

test("the agency FYI says it is not a task, or that nobody was told", () => {
  const told = agencyFyiEmail({ clientName: "DRE", providerLabel: "Meta Ads", assets: [{ name: "A", id: "act_1" }], recipients: 3 });
  assert.match(told.subject, /^FYI: DRE/);
  assert.match(told.text, /3 adresy/);
  assert.match(told.text, /Nic nie trzeba robić/);
  const nobody = agencyFyiEmail({ clientName: "DRE", providerLabel: "Meta Ads", assets: [{ name: "A", id: "act_1" }], recipients: 0 });
  assert.match(nobody.text, /daj mu znać/);
});

test("the agency's assign e-mail carries the steps", () => {
  const mail = agencyAssignEmail({ clientName: "DRE", assets: [{ name: "A", id: "act_1" }], steps: ["Przypisz zasoby"] });
  assert.match(mail.subject, /^Do przypisania: DRE/);
  assert.match(mail.text, /1\. Przypisz zasoby/);
  assert.match(mail.text, /Klient nie musi nic robić/);
});

test("the agency hears about every account a client added themselves", () => {
  const mail = clientAttachedEmail({
    clientName: "DRE",
    providerLabel: "Google Ads",
    assets: [{ name: "DRE 2025", id: "123-456-7890" }],
    panelUrl: "https://dashboard.example.com/dre/polaczenia",
  });
  assert.equal(mail.subject, "FYI: DRE sam podłączył Google Ads");
  assert.match(mail.text, /„DRE 2025” \(123-456-7890\)/);
  assert.match(mail.text, /usuń je w Ustawieniach/);
  assert.match(mail.html, /dashboard\.example\.com\/dre\/polaczenia/);
});

test("Polish address counts", () => {
  assert.equal(plAddresses(1), "1 adres");
  assert.equal(plAddresses(3), "3 adresy");
  assert.equal(plAddresses(5), "5 adresów");
  assert.equal(plAddresses(12), "12 adresów");
  assert.equal(plAddresses(22), "22 adresy");
});

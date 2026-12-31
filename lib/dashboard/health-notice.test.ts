import assert from "node:assert/strict";
import { test } from "node:test";

import { healthNotices, sourcesNeedAttention, type NoticeFacts } from "./health-notice.ts";

const base = (over: Partial<NoticeFacts> = {}): NoticeFacts => ({
  agency: false,
  connectionsHref: "/dre/polaczenia",
  broken: [],
  catchingUp: [],
  lost: [],
  expiring: [],
  idle: [],
  partial: [],
  ...over,
});

const broken3: NoticeFacts["broken"] = [
  { label: "Meta Ads", clientFixable: true, lostByClient: false },
  { label: "Google Ads", clientFixable: true, lostByClient: false },
  { label: "Google Analytics 4", clientFixable: true, lostByClient: false },
];

/** No raw provider wording ever reaches a client line. */
const TECHNICAL = /token|invalid_grant|błąd|error|oauth|api|synchroniz/i;

test("nothing to say: no line at all", () => {
  assert.deepEqual(healthNotices(base()), []);
  assert.deepEqual(healthNotices(base({ agency: true })), []);
});

test("agency: one line with the count, a link to Połączenia and the details behind Szczegóły", () => {
  const [line, ...rest] = healthNotices(base({ agency: true, broken: broken3 }));
  assert.equal(rest.length, 0);
  assert.equal(line.text, "3 źródła danych wymagają uwagi");
  assert.equal(line.tone, "warning");
  assert.deepEqual(line.link, { href: "/dre/polaczenia", label: "Zobacz połączenia" });
  assert.equal(line.details, true);
});

test("agency: a single source is named; lost access and expiring tokens count too", () => {
  assert.equal(
    healthNotices(base({ agency: true, broken: [broken3[1]] }))[0].text,
    "Google Ads nie dostarcza danych - liczby są niepełne"
  );
  assert.equal(healthNotices(base({ agency: true, lost: ["Meta Ads"] }))[0].text, "Kaleido stracił dostęp do części kont Meta Ads");
  assert.equal(
    healthNotices(base({ agency: true, expiring: [{ label: "Meta Ads", daysLeft: 1 }] }))[0].text,
    "Token Meta Ads wygaśnie za 1 dzień"
  );
  // A source already counted as broken isn't counted twice.
  assert.equal(
    healthNotices(base({ agency: true, broken: [broken3[0]], lost: ["Meta Ads", "Google Ads"], expiring: [{ label: "Meta Ads", daysLeft: 3 }] }))[0].text,
    "2 źródła danych wymagają uwagi"
  );
});

test("agency: calm lines when nothing is broken", () => {
  const catching = healthNotices(base({ agency: true, catchingUp: ["Meta Ads"], idle: [{ label: "Google Ads", daysIdle: 4 }] }));
  assert.equal(catching.length, 1);
  assert.equal(catching[0].tone, "neutral");
  assert.match(catching[0].text, /^Meta Ads: połączone ponownie/);
  assert.equal(catching[0].details, true, "the idle note waits under Szczegóły");
  const partial = healthNotices(base({ agency: true, partial: ["Meta Ads"] }));
  assert.equal(partial[0].text, "Meta Ads: część kont zwraca błąd");
  const idle = healthNotices(base({ agency: true, idle: [{ label: "Meta Ads", daysIdle: 5 }] }));
  assert.match(idle[0].text, /od 5 dni nie wyświetla się żadna reklama/);
});

test("client: a calm sentence, no technical words, a link only when they can act", () => {
  const [line] = healthNotices(base({ broken: broken3 }));
  assert.equal(line.text, "Część danych może być chwilowo niepełna - już nad tym pracujemy");
  assert.equal(line.tone, "neutral");
  assert.deepEqual(line.link, { href: "/dre/polaczenia", label: "Zobacz połączenia" });
  assert.equal(line.details, false);
  assert.doesNotMatch(line.text, TECHNICAL);
  // Nothing on Połączenia helps (e.g. TikTok): no link.
  const [tiktok] = healthNotices(base({ broken: [{ label: "TikTok Ads", clientFixable: false, lostByClient: false }] }));
  assert.equal(tiktok.link, null);
});

test("client: lost access and an end date ask them to act, kindly", () => {
  for (const facts of [
    base({ lost: ["Meta Ads"] }),
    base({ broken: [{ label: "Meta Ads", clientFixable: true, lostByClient: true }] }),
  ]) {
    const [line] = healthNotices(facts);
    assert.equal(line.tone, "warning");
    assert.equal(line.text, "Część Waszych kont przestała być dla nas widoczna - dodajcie dostęp ponownie");
    assert.deepEqual(line.link, { href: "/dre/polaczenia", label: "Zobacz, jak" });
  }
  const [expiring] = healthNotices(base({ expiring: [{ label: "Meta Ads", daysLeft: 6 }, { label: "Google Ads", daysLeft: 2 }] }));
  assert.equal(expiring.text, "Połączenie z Google Ads wygaśnie za 2 dni - możecie ustawić je na stałe");
  for (const l of [...healthNotices(base({ lost: ["Meta Ads"] })), expiring]) assert.doesNotMatch(l.text, TECHNICAL);
});

test("client: paused campaigns get their own calm second line", () => {
  const lines = healthNotices(base({ broken: [broken3[0]], idle: [{ label: "Google Ads", daysIdle: 3 }, { label: "Meta Ads", daysIdle: 9 }] }));
  assert.equal(lines.length, 2);
  assert.match(lines[1].text, /^Google Ads i Meta Ads: od 9 dni/);
  assert.equal(lines[1].tone, "neutral");
  const catching = healthNotices(base({ catchingUp: ["Meta Ads", "Google Analytics 4"] }));
  assert.equal(catching[0].text, "Dane z Meta Ads i Google Analytics 4 uzupełnią się w ciągu około 30 minut");
});

test("Polish plurals for the count", () => {
  assert.equal(sourcesNeedAttention(1), "1 źródło danych wymaga uwagi");
  assert.equal(sourcesNeedAttention(2), "2 źródła danych wymagają uwagi");
  assert.equal(sourcesNeedAttention(4), "4 źródła danych wymagają uwagi");
  assert.equal(sourcesNeedAttention(5), "5 źródeł danych wymaga uwagi");
  assert.equal(sourcesNeedAttention(12), "12 źródeł danych wymaga uwagi");
  assert.equal(sourcesNeedAttention(22), "22 źródła danych wymagają uwagi");
});

test("service-account failures: the agency reads what's wrong, the client no jargon and no link", () => {
  const sa: NoticeFacts["broken"] = [
    { label: "Google Ads", clientFixable: false, lostByClient: false, serviceAccount: true },
  ];
  const [agency] = healthNotices(base({ agency: true, broken: sa }));
  assert.equal(
    agency.text,
    "Google Ads nie dostarcza danych - konto serwisowe nie ma dostępu albo nie jest ustawione (co zrobić: Szczegóły)"
  );
  assert.equal(agency.details, true);
  // Counted like any other source when several need attention.
  assert.equal(healthNotices(base({ agency: true, broken: [...sa, broken3[0]] }))[0].text, "2 źródła danych wymagają uwagi");

  const client = healthNotices(base({ broken: sa }));
  assert.equal(client.length, 1);
  assert.equal(client[0].text, "Część danych może być chwilowo niepełna - już nad tym pracujemy");
  assert.equal(client[0].link, null);
  for (const line of client) {
    assert.doesNotMatch(line.text, TECHNICAL);
    assert.doesNotMatch(line.text, /serwisow|MCC|admin\.google|konto usługi/i);
  }
});

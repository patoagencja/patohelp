import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { RANGE_LABELS } from "../dashboard/ranges.ts";
import {
  DAILY_LIMIT,
  QUESTION_MAX,
  answerPatch,
  appOrigin,
  buildContext,
  contextLine,
  contextParts,
  deepLink,
  deepLinkPath,
  findDuplicate,
  isQuestionStatus,
  oneLine,
  pageLabel,
  pageOf,
  placeholderFor,
  plQuestions,
  rangeFromSearch,
  rangeText,
  rateLimit,
  sanitizeContext,
  validateNote,
  validateQuestion,
  warsawDayStart,
  type AskContext,
} from "./rules.ts";

const PRESETS = RANGE_LABELS as Record<string, string>;

const KPI: AskContext = {
  page: "",
  card: "kpi",
  label: "Wydatki",
  metric: "spend",
  campaignId: null,
  provider: null,
  alertId: null,
  range: { key: "30d", from: null, to: null },
};

describe("pageOf", () => {
  test("reads the page under the client's slug", () => {
    assert.equal(pageOf("/nordwood", "nordwood"), "");
    assert.equal(pageOf("/nordwood/", "nordwood"), "");
    assert.equal(pageOf("/nordwood/reklamy", "nordwood"), "reklamy");
    assert.equal(pageOf("/nordwood/reklamy/kreacje?range=7d", "nordwood"), "reklamy");
    assert.equal(pageOf("/nordwood/alerty#x", "nordwood"), "alerty");
  });

  test("refuses paths outside the client's panel", () => {
    assert.equal(pageOf("/other/reklamy", "nordwood"), null);
    assert.equal(pageOf("/", "nordwood"), null);
    assert.equal(pageOf("/nordwood/%3Cscript%3E", "nordwood"), null);
  });
});

describe("rangeFromSearch", () => {
  test("a valid custom pair wins over the preset", () => {
    assert.deepEqual(rangeFromSearch("?range=7d&from=2026-12-01&to=2026-12-15", ""), {
      key: null,
      from: "2026-12-01",
      to: "2026-12-15",
    });
  });

  test("a preset key", () => {
    assert.deepEqual(rangeFromSearch("range=month", "reklamy"), { key: "month", from: null, to: null });
  });

  test("pages with a date picker default to the last 30 days", () => {
    assert.deepEqual(rangeFromSearch("", ""), { key: "30d", from: null, to: null });
    assert.deepEqual(rangeFromSearch("?from=2026-02-31&to=2026-03-02", "reklamy"), {
      key: "30d",
      from: null,
      to: null,
    });
  });

  test("pages without one have no range", () => {
    assert.equal(rangeFromSearch("", "alerty"), null);
    assert.equal(rangeFromSearch("?range=<b>", "alerty"), null);
  });

  test("a reversed pair is ignored", () => {
    assert.deepEqual(rangeFromSearch("?from=2026-12-15&to=2026-12-01", "alerty"), null);
  });
});

describe("rangeText", () => {
  test("presets use the dashboard's own labels", () => {
    assert.equal(rangeText({ key: "30d", from: null, to: null }, PRESETS), "Ostatnie 30 dni");
    assert.equal(rangeText({ key: "prev_month", from: null, to: null }, PRESETS), "Poprzedni miesiąc");
    assert.equal(rangeText({ key: "odd", from: null, to: null }, PRESETS), "odd");
  });

  test("custom ranges, within and across years", () => {
    assert.equal(rangeText({ key: null, from: "2026-12-01", to: "2026-12-31" }, PRESETS), "1.12 - 31.12.2026");
    assert.equal(rangeText({ key: null, from: "2026-12-20", to: "2027-01-05" }, PRESETS), "20.12.2026 - 5.01.2027");
    assert.equal(rangeText({ key: null, from: "2026-12-24", to: "2026-12-24" }, PRESETS), "24.12.2026");
  });

  test("no range, no text", () => {
    assert.equal(rangeText(null, PRESETS), null);
  });
});

describe("sanitizeContext", () => {
  test("keeps the known fields", () => {
    assert.deepEqual(sanitizeContext(KPI), KPI);
  });

  test("drops what doesn't belong to the card", () => {
    const ctx = sanitizeContext({ ...KPI, campaignId: "123", provider: "meta_ads", alertId: "a1", extra: "x" });
    assert.ok(ctx);
    assert.equal(ctx.campaignId, null);
    assert.equal(ctx.provider, null);
    assert.equal(ctx.alertId, null);
    assert.equal("extra" in ctx, false);
  });

  test("campaign and alert ids survive on their own cards", () => {
    const c = sanitizeContext({ ...KPI, card: "campaign", label: "Wiosna", campaignId: "120210", provider: "meta_ads" });
    assert.equal(c?.campaignId, "120210");
    assert.equal(c?.provider, "meta_ads");
    const a = sanitizeContext({ ...KPI, card: "alert", page: "alerty", alertId: "streak:clicks:2026-12-28", range: null });
    assert.equal(a?.alertId, "streak:clicks:2026-12-28");
  });

  test("refuses unknown cards and pages that aren't one segment", () => {
    assert.equal(sanitizeContext({ ...KPI, card: "secret" }), null);
    assert.equal(sanitizeContext({ ...KPI, page: "../clients" }), null);
    assert.equal(sanitizeContext({ ...KPI, page: "//evil.example" }), null);
    assert.equal(sanitizeContext({ ...KPI, page: 5 }), null);
    assert.equal(sanitizeContext(null), null);
    assert.equal(sanitizeContext([]), null);
  });

  test("bad ranges, providers and ids are dropped, not trusted", () => {
    const ctx = sanitizeContext({
      ...KPI,
      card: "campaign",
      campaignId: "1 OR 1=1; drop",
      provider: "evil",
      metric: "<b>",
      range: { from: "2026-13-01", to: "2026-12-01", key: "../../x" },
    });
    assert.ok(ctx);
    assert.equal(ctx.campaignId, null);
    assert.equal(ctx.provider, null);
    assert.equal(ctx.metric, null);
    assert.equal(ctx.range, null);
  });

  test("labels are one short line", () => {
    const ctx = sanitizeContext({ ...KPI, label: `Wydatki\n\u0000${"x".repeat(400)}` });
    assert.ok(ctx);
    assert.ok(ctx.label.length <= 160);
    assert.doesNotMatch(ctx.label, /[\n\u0000]/);
  });

  test("buildContext attaches where and when", () => {
    const ctx = buildContext(
      { card: "chart", label: "Wizyty dzień po dniu", metric: "sessions" },
      { page: "", range: { key: "7d", from: null, to: null } }
    );
    assert.equal(ctx?.page, "");
    assert.equal(ctx?.range?.key, "7d");
  });
});

describe("contextParts / contextLine", () => {
  test("a KPI tile", () => {
    assert.deepEqual(contextParts(KPI, PRESETS), ["Przegląd", "Wydatki", "Ostatnie 30 dni"]);
  });

  test("a campaign row names the platform", () => {
    const ctx = sanitizeContext({
      ...KPI,
      page: "reklamy",
      card: "campaign",
      label: "Wiosna 2027",
      campaignId: "42",
      provider: "google_ads",
      range: { key: "7d" },
    });
    assert.ok(ctx);
    assert.equal(contextLine(ctx, PRESETS), "Reklamy · Kampania: Wiosna 2027 (Google) · Ostatnie 7 dni");
  });

  test("an alert without a range", () => {
    const ctx = sanitizeContext({ ...KPI, page: "alerty", card: "alert", label: "Mniej kliknięć", alertId: "a", range: null });
    assert.ok(ctx);
    assert.equal(contextLine(ctx, PRESETS), "Alerty · Alert: Mniej kliknięć");
  });

  test("the chart's own label, the general question just the page", () => {
    const chart = sanitizeContext({ ...KPI, card: "chart", label: "Wizyty dzień po dniu" });
    assert.ok(chart);
    assert.equal(contextLine(chart, PRESETS), "Przegląd · Wizyty dzień po dniu · Ostatnie 30 dni");
    const page = sanitizeContext({ ...KPI, card: "page", label: "", page: "kalendarz", range: null });
    assert.ok(page);
    assert.equal(contextLine(page, PRESETS), "Kalendarz");
  });

  test("page labels", () => {
    assert.equal(pageLabel(""), "Przegląd");
    assert.equal(pageLabel("sprzedaz"), "Sprzedaż");
    assert.equal(pageLabel("nowa-strona"), "Nowa strona");
  });
});

describe("deep links", () => {
  test("paths keep the range", () => {
    assert.equal(deepLinkPath("nordwood", KPI), "/nordwood?range=30d");
    assert.equal(
      deepLinkPath("nordwood", { ...KPI, page: "reklamy", range: { key: null, from: "2026-12-01", to: "2026-12-07" } }),
      "/nordwood/reklamy?from=2026-12-01&to=2026-12-07"
    );
    assert.equal(deepLinkPath("nordwood", { ...KPI, page: "alerty", range: null }), "/nordwood/alerty");
  });

  test("the slug is encoded", () => {
    assert.equal(deepLinkPath("a b", { ...KPI, range: null }), "/a%20b");
  });

  test("absolute links only on a plain http(s) app URL", () => {
    assert.equal(deepLink("https://panel.example.com/", "nordwood", KPI), "https://panel.example.com/nordwood?range=30d");
    assert.equal(deepLink("https://panel.example.com/app/", "nordwood", KPI), "https://panel.example.com/app/nordwood?range=30d");
    assert.equal(deepLink("javascript:alert(1)", "nordwood", KPI), null);
    assert.equal(deepLink("", "nordwood", KPI), null);
    assert.equal(deepLink(undefined, "nordwood", KPI), null);
    assert.equal(appOrigin("not a url"), null);
  });
});

describe("validateQuestion", () => {
  test("trims and keeps line breaks", () => {
    assert.deepEqual(validateQuestion("  Czemu w środę spadło?\r\n\r\n\r\n\r\nI co dalej?  "), {
      ok: true,
      value: "Czemu w środę spadło?\n\nI co dalej?",
    });
  });

  test("too short, too long, not text", () => {
    assert.equal(validateQuestion("  a  ").ok, false);
    assert.equal(validateQuestion("").ok, false);
    assert.equal(validateQuestion(42).ok, false);
    assert.equal(validateQuestion("x".repeat(QUESTION_MAX)).ok, true);
    const long = validateQuestion("x".repeat(QUESTION_MAX + 1));
    assert.equal(long.ok, false);
    if (!long.ok) assert.match(long.error, /1000 znaków/);
  });

  test("control characters become spaces", () => {
    const r = validateQuestion("Czemu\u0000 tak?");
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.value, "Czemu  tak?");
  });
});

describe("validateNote / answerPatch", () => {
  test("empty notes are null", () => {
    assert.deepEqual(validateNote("   "), { ok: true, value: null });
    assert.deepEqual(validateNote(null), { ok: true, value: null });
    assert.deepEqual(validateNote(" Odpisane mailem "), { ok: true, value: "Odpisane mailem" });
    assert.equal(validateNote("x".repeat(1001)).ok, false);
  });

  test("answered and reopened", () => {
    const now = new Date("2026-12-31T10:00:00Z");
    assert.deepEqual(answerPatch(true, "Tak", now), {
      status: "answered",
      answered_at: "2026-12-31T10:00:00.000Z",
      agency_note: "Tak",
    });
    assert.deepEqual(answerPatch(false, null, now), { status: "open", answered_at: null, agency_note: null });
  });

  test("statuses", () => {
    assert.equal(isQuestionStatus("open"), true);
    assert.equal(isQuestionStatus("answered"), true);
    assert.equal(isQuestionStatus("closed"), false);
  });
});

describe("rate limit", () => {
  test("Warsaw midnight in winter and summer", () => {
    assert.equal(warsawDayStart(new Date("2026-12-31T10:00:00Z")).toISOString(), "2026-12-30T23:00:00.000Z");
    assert.equal(warsawDayStart(new Date("2026-07-15T10:00:00Z")).toISOString(), "2026-07-14T22:00:00.000Z");
  });

  test("just after midnight in Warsaw is already the next day", () => {
    // 23:30 UTC on 31 Dec = 00:30 on 1 Jan in Warsaw.
    assert.equal(warsawDayStart(new Date("2026-12-31T23:30:00Z")).toISOString(), "2026-12-31T23:00:00.000Z");
  });

  test("the days the clocks change", () => {
    // 29 March 2026: clocks go forward at 2:00; the day started in winter time.
    assert.equal(warsawDayStart(new Date("2026-03-29T12:00:00Z")).toISOString(), "2026-03-28T23:00:00.000Z");
    // 25 October 2026: clocks go back at 3:00; the day started in summer time.
    assert.equal(warsawDayStart(new Date("2026-10-25T12:00:00Z")).toISOString(), "2026-10-24T22:00:00.000Z");
  });

  test("ten a day", () => {
    assert.deepEqual(rateLimit(0), { ok: true, remaining: DAILY_LIMIT });
    assert.deepEqual(rateLimit(9), { ok: true, remaining: 1 });
    assert.deepEqual(rateLimit(10), { ok: false, remaining: 0 });
    assert.deepEqual(rateLimit(14), { ok: false, remaining: 0 });
    assert.deepEqual(rateLimit(-3), { ok: true, remaining: DAILY_LIMIT });
  });

  test("a double tap is the same question", () => {
    const now = new Date("2026-12-31T10:00:00Z");
    const rows = [
      { id: "1", asked_by: "u1", question: "Czemu  w środę spadło?", created_at: "2026-12-31T09:59:10Z" },
      { id: "2", asked_by: "u2", question: "Inne", created_at: "2026-12-31T09:59:50Z" },
    ];
    assert.equal(findDuplicate(rows, "u1", "czemu w środę spadło?", now)?.id, "1");
    assert.equal(findDuplicate(rows, "u2", "czemu w środę spadło?", now), null);
    assert.equal(findDuplicate(rows, "u1", "czemu w środę spadło?", new Date("2026-12-31T10:05:00Z")), null);
  });
});

describe("copy", () => {
  test("placeholders", () => {
    assert.equal(placeholderFor("kpi"), "np. Czemu w środę spadło?");
    assert.match(placeholderFor("campaign"), /kampania/);
  });

  test("Polish plurals", () => {
    assert.equal(plQuestions(1), "1 pytanie");
    assert.equal(plQuestions(3), "3 pytania");
    assert.equal(plQuestions(5), "5 pytań");
    assert.equal(plQuestions(12), "12 pytań");
    assert.equal(plQuestions(22), "22 pytania");
  });

  test("oneLine", () => {
    assert.equal(oneLine("  a\n\tb  ", 10), "a b");
    assert.equal(oneLine("abcdefghij", 5), "abcd…");
  });
});

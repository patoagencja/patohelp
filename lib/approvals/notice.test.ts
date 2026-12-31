import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { batchDecisionNotice, decisionNotice, type DecisionNoticeInput } from "./notice.ts";

const BASE: DecisionNoticeInput = {
  clientName: "Nordwood",
  title: "Wiosna - feed 1",
  batchName: "Kampania wiosenna",
  decision: "approved",
  comment: null,
  decidedBy: "ania@nordwood.example",
  link: "https://panel.example.com/nordwood/akceptacja",
  stillPending: 2,
};

describe("decisionNotice", () => {
  test("approval: subject, text and the panel link", () => {
    const n = decisionNotice(BASE);
    assert.equal(n.subject, "Nordwood: zaakceptowano „Wiosna - feed 1”");
    assert.match(n.text, /Klient Nordwood zaakceptował projekt „Wiosna - feed 1”\./);
    assert.match(n.text, /Zestaw: Kampania wiosenna/);
    assert.match(n.text, /Decyzja: ania@nordwood\.example/);
    assert.match(n.text, /Czeka jeszcze: 2 projekty\./);
    assert.match(n.text, /https:\/\/panel\.example\.com\/nordwood\/akceptacja/);
    assert.match(n.html, /Zaakceptowane/);
    assert.match(n.html, /href="https:\/\/panel\.example\.com\/nordwood\/akceptacja"/);
    assert.doesNotMatch(n.html, /Co poprawić/);
  });

  test("changes: the comment word for word", () => {
    const n = decisionNotice({
      ...BASE,
      decision: "changes_requested",
      comment: "Większe logo\nInny kolor tła",
      stillPending: 0,
    });
    assert.equal(n.subject, "Nordwood: poprawki do „Wiosna - feed 1”");
    assert.match(n.text, /prosi o poprawki/);
    assert.match(n.text, /Co poprawić:\nWiększe logo\nInny kolor tła/);
    assert.match(n.text, /Nic więcej nie czeka na decyzję\./);
    assert.match(n.html, /Poprawki/);
    assert.match(n.html, /Większe logo\nInny kolor tła/);
  });

  test("escapes everything a person typed", () => {
    const n = decisionNotice({
      ...BASE,
      clientName: "A&B <Sp>",
      title: '<img src=x onerror="alert(1)">',
      batchName: "<b>zestaw</b>",
      decision: "changes_requested",
      comment: "<script>alert('x')</script>",
      decidedBy: "<i>kto</i>",
    });
    assert.doesNotMatch(n.html, /<script>/);
    assert.doesNotMatch(n.html, /<img src=x/);
    assert.doesNotMatch(n.html, /<b>zestaw<\/b>/);
    assert.doesNotMatch(n.html, /<i>kto<\/i>/);
    assert.match(n.html, /&lt;script&gt;alert\(&#39;x&#39;\)&lt;\/script&gt;/);
    assert.match(n.html, /A&amp;B &lt;Sp&gt;/);
  });

  test("no link or a non-http link: no button", () => {
    assert.doesNotMatch(decisionNotice({ ...BASE, link: null }).html, /<a /);
    assert.doesNotMatch(decisionNotice({ ...BASE, link: "javascript:alert(1)" }).html, /<a /);
    assert.doesNotMatch(decisionNotice({ ...BASE, link: null }).text, /Zobacz w panelu/);
  });

  test("subject stays one short line", () => {
    const n = decisionNotice({ ...BASE, title: `Bardzo\ndługi ${"tytuł ".repeat(40)}` });
    assert.doesNotMatch(n.subject, /\n/);
    assert.ok(n.subject.length < 160);
    assert.match(n.subject, /…”$/);
  });

  test("unknown decider and one pending", () => {
    const n = decisionNotice({ ...BASE, decidedBy: null, stillPending: 1, batchName: null });
    assert.doesNotMatch(n.text, /Decyzja:/);
    assert.doesNotMatch(n.text, /Zestaw:/);
    assert.match(n.text, /Czeka jeszcze: 1 projekt\./);
  });
});

describe("versions and whole zestawy", () => {
  test("a corrected version says which one", () => {
    const n = decisionNotice({ ...BASE, version: 2 });
    assert.ok(n.subject.endsWith("(wersja 2)"));
    assert.ok(n.text.includes("(wersja 2)."));
    assert.ok(n.html.includes("wersja 2"));
    assert.ok(!decisionNotice(BASE).subject.includes("wersja"));
  });

  test("one e-mail for a zestaw approved at once", () => {
    const n = batchDecisionNotice({
      clientName: "Nordwood",
      batchName: "Kampania wiosenna",
      titles: ["A", "B <i>", "C"],
      decidedBy: "ania@nordwood.example",
      link: "https://panel.example.com/nordwood/akceptacja",
      stillPending: 0,
    });
    assert.equal(n.subject, "Nordwood: zaakceptowano zestaw „Kampania wiosenna” (3 projekty)");
    assert.ok(n.text.includes("- B <i>"));
    assert.ok(n.html.includes("B &lt;i&gt;"));
    assert.ok(n.text.includes("Nic więcej nie czeka na decyzję."));
    const unnamed = batchDecisionNotice({ clientName: "N", batchName: null, titles: ["A", "B"], decidedBy: null, link: null, stillPending: 2 });
    assert.equal(unnamed.subject, "N: zaakceptowano 2 projekty naraz");
    assert.ok(unnamed.text.includes("Czeka jeszcze: 2 projekty."));
  });
});

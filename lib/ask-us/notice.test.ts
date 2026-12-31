import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { questionNotice, type QuestionNoticeInput } from "./notice.ts";

const BASE: QuestionNoticeInput = {
  clientName: "Nordwood",
  question: "Czemu w środę spadło?",
  askedBy: "ania@nordwood.example",
  context: "Przegląd · Wizyty · Ostatnie 30 dni",
  link: "https://panel.example.com/nordwood?range=30d",
  inboxLink: "https://panel.example.com/clients#pytania",
};

describe("questionNotice", () => {
  test("subject, text, the deep link and the inbox", () => {
    const n = questionNotice(BASE);
    assert.equal(n.subject, "Pytanie od Nordwood: „Czemu w środę spadło?”");
    assert.match(n.text, /Klient Nordwood zadał pytanie w panelu:\n\nCzemu w środę spadło\?/);
    assert.match(n.text, /Dotyczy: Przegląd · Wizyty · Ostatnie 30 dni/);
    assert.match(n.text, /Pyta: ania@nordwood\.example/);
    assert.match(n.text, /Otwórz to miejsce w panelu: https:\/\/panel\.example\.com\/nordwood\?range=30d/);
    assert.match(n.text, /Wszystkie pytania klientów: https:\/\/panel\.example\.com\/clients#pytania/);
    assert.match(n.html, /href="https:\/\/panel\.example\.com\/nordwood\?range=30d"/);
    assert.match(n.html, /Wszystkie pytania klientów/);
  });

  test("long questions are cut in the subject, never in the body", () => {
    const question = `${"Bardzo długie pytanie ".repeat(10)}koniec`;
    const n = questionNotice({ ...BASE, question });
    assert.ok(n.subject.length < 110);
    assert.match(n.subject, /…”$/);
    assert.match(n.text, /koniec/);
  });

  test("no app URL: no buttons, no asker line when unknown", () => {
    const n = questionNotice({ ...BASE, link: null, inboxLink: null, askedBy: null });
    assert.doesNotMatch(n.html, /<a /);
    assert.doesNotMatch(n.text, /Pyta:/);
    assert.doesNotMatch(n.text, /Otwórz/);
  });

  test("only http(s) links become buttons", () => {
    const n = questionNotice({ ...BASE, link: "javascript:alert(1)", inboxLink: "data:text/html,x" });
    assert.doesNotMatch(n.html, /javascript:/);
    assert.doesNotMatch(n.html, /data:text/);
  });

  test("escapes everything a person typed", () => {
    const n = questionNotice({
      ...BASE,
      clientName: "A&B <Sp>",
      question: "<script>alert('x')</script>",
      askedBy: "<i>kto</i>",
      context: '<img src=x onerror="alert(1)">',
    });
    assert.doesNotMatch(n.html, /<script>/);
    assert.doesNotMatch(n.html, /<img src=x/);
    assert.doesNotMatch(n.html, /<i>kto<\/i>/);
    assert.match(n.html, /&lt;script&gt;alert\(&#39;x&#39;\)&lt;\/script&gt;/);
    assert.match(n.html, /A&amp;B &lt;Sp&gt;/);
  });

  test("the question keeps its line breaks", () => {
    const n = questionNotice({ ...BASE, question: "Pierwsza linia\nDruga linia" });
    assert.match(n.html, /Pierwsza linia\nDruga linia/);
    assert.match(n.html, /white-space:pre-line/);
  });
});

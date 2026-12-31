import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MAIL_ITEMS_SHOWN, clientMail, clientMailWording, type ClientMailInput } from "./client-mail.ts";

const BASE: ClientMailInput = {
  kind: "batch",
  clientName: "Nordwood",
  sections: [
    {
      name: "Kampania wiosenna",
      meta: null,
      items: [
        { title: "Wiosna - feed 1", version: 1 },
        { title: "Wiosna - stories", version: 1 },
        { title: "Wiosna - baner", version: 1 },
      ],
    },
  ],
  link: "https://panel.example.com/nordwood/akceptacja",
  footer: "Kaleido · przygotowane przez patoagencja",
};

describe("clientMailWording", () => {
  test("Polish plural forms per kind", () => {
    assert.equal(clientMailWording("batch", 1).subject, "Masz 1 nowy projekt do akceptacji");
    assert.equal(clientMailWording("batch", 3).subject, "Masz 3 nowe projekty do akceptacji");
    assert.equal(clientMailWording("batch", 5).subject, "Masz 5 nowych projektów do akceptacji");
    assert.equal(clientMailWording("batch", 12).subject, "Masz 12 nowych projektów do akceptacji");
    assert.equal(clientMailWording("batch", 22).subject, "Masz 22 nowe projekty do akceptacji");
    assert.equal(clientMailWording("revised", 1).subject, "Masz 1 poprawiony projekt do akceptacji");
    assert.equal(clientMailWording("revised", 2).subject, "Masz 2 poprawione projekty do akceptacji");
    assert.equal(clientMailWording("reminder", 1).subject, "Przypomnienie: 1 projekt czeka na akceptację");
    assert.equal(clientMailWording("reminder", 3).subject, "Przypomnienie: 3 projekty czekają na akceptację");
    assert.equal(clientMailWording("reminder", 7).headline, "7 projektów czeka na akceptację");
  });
});

describe("clientMail", () => {
  test("a new zestaw: subject with the client, every title, the link", () => {
    const m = clientMail(BASE);
    assert.equal(m.subject, "Masz 3 nowe projekty do akceptacji – Nordwood");
    for (const t of ["Wiosna - feed 1", "Wiosna - stories", "Wiosna - baner", "Kampania wiosenna"]) {
      assert.ok(m.html.includes(t), t);
      assert.ok(m.text.includes(t), t);
    }
    assert.ok(m.html.includes('href="https://panel.example.com/nordwood/akceptacja"'));
    assert.ok(m.text.includes("Obejrzyj projekty: https://panel.example.com/nordwood/akceptacja"));
    assert.ok(m.html.includes("prefers-color-scheme: dark"));
  });

  test("corrected versions show the version and what the client asked for", () => {
    const m = clientMail({
      ...BASE,
      kind: "revised",
      sections: [{ name: null, meta: null, items: [{ title: "Baner", version: 2, request: "Większe logo,\n inne tło" }] }],
    });
    assert.equal(m.subject, "Masz 1 poprawiony projekt do akceptacji – Nordwood");
    assert.ok(m.html.includes("wersja 2"));
    assert.ok(m.html.includes("Twoje uwagi:</span> Większe logo, inne tło"));
    assert.ok(m.text.includes("Baner (wersja 2)\n  Twoje uwagi: Większe logo, inne tło"));
  });

  test("the reminder groups by zestaw with when it was sent", () => {
    const m = clientMail({
      ...BASE,
      kind: "reminder",
      sections: [
        { name: "Zima", meta: "wysłany 27 gru", items: [{ title: "A", version: 1 }] },
        { name: null, meta: "wysłany 28 gru", items: [{ title: "B", version: 1 }] },
      ],
    });
    assert.equal(m.subject, "Przypomnienie: 2 projekty czekają na akceptację – Nordwood");
    assert.ok(m.text.includes("Zestaw: Zima · wysłany 27 gru"));
    assert.ok(m.html.includes("Zestaw projektów"));
  });

  test("long lists are cut and counted", () => {
    const items = Array.from({ length: MAIL_ITEMS_SHOWN + 3 }, (_, i) => ({ title: `Projekt ${i + 1}`, version: 1 }));
    const m = clientMail({ ...BASE, sections: [{ name: null, meta: null, items }] });
    assert.ok(m.html.includes(`Projekt ${MAIL_ITEMS_SHOWN}<`));
    assert.ok(!m.html.includes(`Projekt ${MAIL_ITEMS_SHOWN + 1}<`));
    assert.ok(m.text.includes("i 3 kolejne"));
    assert.ok(m.subject.startsWith(`Masz ${MAIL_ITEMS_SHOWN + 3} nowych`));
  });

  test("escapes what people typed; drops unsafe links and colours", () => {
    const m = clientMail({
      ...BASE,
      clientName: "A&B <script>",
      sections: [{ name: '"><img src=x>', meta: null, items: [{ title: "<b>x</b>", version: 1, request: null }] }],
      link: "javascript:alert(1)",
      button: { bg: "red;background:url(x)", fg: "#ffffff" },
    });
    assert.ok(!m.html.includes("<script>"));
    assert.ok(!m.html.includes("<b>x</b>"));
    assert.ok(!m.html.includes('"><img'));
    assert.ok(!m.html.includes("javascript:"));
    assert.ok(!m.html.includes("url(x)"));
    assert.ok(m.html.includes("#16191f"));
  });

  test("brand colours on the button when valid", () => {
    const m = clientMail({ ...BASE, button: { bg: "#0e7490", fg: "#ffffff" }, brandRows: "<tr><td>LOGO</td></tr>" });
    assert.ok(m.html.includes("background:#0e7490;color:#ffffff"));
    assert.ok(m.html.includes("<tr><td>LOGO</td></tr>"));
  });
});

// The client's e-mails about "Do akceptacji": a new zestaw from the agency,
// corrected versions of designs they sent back, and the one reminder for a
// zestaw still waiting after a few days. Pure and import-free (unit tests
// run it under Node's type stripping). Titles, comments and names come from
// people, so everything is escaped here; only `brandRows` (made by
// lib/notify/email-brand.ts, which escapes on its own) goes in as HTML.

export type ClientMailKind = "batch" | "revised" | "reminder";

export interface ClientMailItem {
  title: string;
  /** 1 = first version; 2+ shows "Wersja 2". */
  version: number;
  /** What the client asked for on the previous version (corrected versions). */
  request?: string | null;
}

export interface ClientMailSection {
  /** The zestaw's name; null = unnamed. */
  name: string | null;
  /** "wysłany 27 gru" - formatted by the caller (Warsaw time). */
  meta: string | null;
  items: ClientMailItem[];
}

export interface ClientMailInput {
  kind: ClientMailKind;
  clientName: string;
  sections: ClientMailSection[];
  /** Absolute link to the client's "Do akceptacji" tab; null = no button. */
  link: string | null;
  /** The client's logo strip + accent line (brandHeaderRows); trusted HTML. */
  brandRows?: string;
  /** Brand colours for the button; anything not #rrggbb falls back to ink. */
  button?: { bg: string; fg: string } | null;
  /** The product line under everything (KALEIDO_FOOTER). */
  footer: string;
}

export interface ClientMail {
  subject: string;
  text: string;
  html: string;
}

/** Designs listed one by one; the rest are counted. */
export const MAIL_ITEMS_SHOWN = 8;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const HEX = /^#[0-9a-f]{6}$/i;

function oneLine(s: string, max: number): string {
  const v = s.replace(/\s+/g, " ").trim();
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v;
}

function plForm(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n);
  if (abs === 1) return one;
  const last = abs % 10;
  const lastTwo = abs % 100;
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
}

function safeLink(link: string | null): string | null {
  if (!link) return null;
  try {
    const url = new URL(link);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** "Masz 3 nowe projekty do akceptacji" and the rest of the wording, per kind. */
export function clientMailWording(kind: ClientMailKind, n: number): {
  subject: string;
  kicker: string;
  headline: string;
  lead: string;
  cta: string;
  why: string;
} {
  if (kind === "revised") {
    const what = `${n} ${plForm(n, "poprawiony projekt", "poprawione projekty", "poprawionych projektów")}`;
    return {
      subject: `Masz ${what} do akceptacji`,
      kicker: "Poprawione wersje",
      headline: `Masz ${what} do akceptacji`,
      lead:
        n === 1
          ? "Agencja wprowadziła Twoje uwagi. Zobacz nową wersję obok poprzedniej i zdecyduj, czy jest gotowa."
          : "Agencja wprowadziła Twoje uwagi. Zobacz nowe wersje obok poprzednich i zdecyduj, czy są gotowe.",
      cta: n === 1 ? "Zobacz nową wersję" : "Zobacz nowe wersje",
      why: "Wysłane automatycznie, gdy agencja dodała poprawione wersje projektów.",
    };
  }
  if (kind === "reminder") {
    const waits = `${n} ${plForm(n, "projekt czeka", "projekty czekają", "projektów czeka")}`;
    return {
      subject: `Przypomnienie: ${waits} na akceptację`,
      kicker: "Przypomnienie",
      headline: `${waits.charAt(0).toUpperCase()}${waits.slice(1)} na akceptację`,
      lead:
        n === 1
          ? "Ten projekt reklamy od kilku dni czeka na Twoją decyzję. Wystarczy chwila: kliknij „Akceptuję” albo napisz, co poprawić."
          : "Te projekty reklam od kilku dni czekają na Twoją decyzję. Wystarczy chwila: przy każdym kliknij „Akceptuję” albo napisz, co poprawić.",
      cta: n === 1 ? "Obejrzyj projekt" : "Obejrzyj projekty",
      why: "Przypominamy raz, kilka dni po wysłaniu zestawu.",
    };
  }
  const what = `${n} ${plForm(n, "nowy projekt", "nowe projekty", "nowych projektów")}`;
  return {
    subject: `Masz ${what} do akceptacji`,
    kicker: "Do akceptacji",
    headline: `Masz ${what} do akceptacji`,
    lead:
      n === 1
        ? "Agencja przygotowała projekt reklamy. Obejrzyj go w panelu i kliknij „Akceptuję” albo napisz, co poprawić."
        : "Agencja przygotowała projekty reklam. Obejrzyj je w panelu i przy każdym kliknij „Akceptuję” albo napisz, co poprawić.",
    cta: n === 1 ? "Obejrzyj projekt" : "Obejrzyj projekty",
    why: "Wysłane automatycznie, gdy agencja dodała projekty do akceptacji.",
  };
}

// Dark mode for the clients that honour it (Apple Mail, iOS, Outlook.com via
// [data-ogsc]); the rest show the light version. The logo strip stays white
// on purpose: logos are drawn for white (lib/notify/email-brand.ts).
const DARK_CSS = `
  @media (prefers-color-scheme: dark) {
    .k-bg { background:#0e1116 !important; }
    .k-card { background:#171b22 !important; border-color:#262c36 !important; }
    .k-ink { color:#f1f3f6 !important; }
    .k-muted { color:#a3acb9 !important; }
    .k-faint { color:#7d8796 !important; }
    .k-panel { background:#1e232c !important; border-color:#2a313c !important; }
    .k-line { border-color:#2a313c !important; }
    .k-quote { background:#252b35 !important; color:#d6dbe2 !important; }
    .k-chip { background:#2c3440 !important; color:#d6dbe2 !important; }
    .k-kick { color:#f2b866 !important; }
  }
  [data-ogsc] .k-bg { background:#0e1116 !important; }
  [data-ogsc] .k-card { background:#171b22 !important; border-color:#262c36 !important; }
  [data-ogsc] .k-ink { color:#f1f3f6 !important; }
  [data-ogsc] .k-muted { color:#a3acb9 !important; }
  [data-ogsc] .k-faint { color:#7d8796 !important; }
  [data-ogsc] .k-panel { background:#1e232c !important; border-color:#2a313c !important; }
  [data-ogsc] .k-line { border-color:#2a313c !important; }
  [data-ogsc] .k-quote { background:#252b35 !important; color:#d6dbe2 !important; }
  [data-ogsc] .k-chip { background:#2c3440 !important; color:#d6dbe2 !important; }
  [data-ogsc] .k-kick { color:#f2b866 !important; }
  @media only screen and (max-width:480px) {
    .k-px { padding-left:20px !important; padding-right:20px !important; }
    .k-head { font-size:21px !important; }
  }`;

export function clientMail(input: ClientMailInput): ClientMail {
  const sections = input.sections
    .map((s) => ({ ...s, items: s.items.filter((i) => i.title.trim()) }))
    .filter((s) => s.items.length);
  const total = sections.reduce((n, s) => n + s.items.length, 0);
  const w = clientMailWording(input.kind, total);
  const client = oneLine(input.clientName, 60);
  const subject = `${w.subject} – ${client}`;
  const link = safeLink(input.link);
  const button =
    input.button && HEX.test(input.button.bg) && HEX.test(input.button.fg)
      ? input.button
      : { bg: "#16191f", fg: "#ffffff" };

  // The first designs in order across zestawy; the rest are a count.
  let budget = MAIL_ITEMS_SHOWN;
  const shown = sections.map((s) => {
    const items = s.items.slice(0, Math.max(0, budget));
    budget -= items.length;
    return { ...s, items };
  });
  const hidden = total - shown.reduce((n, s) => n + s.items.length, 0);
  const more = hidden > 0 ? `i ${hidden} ${plForm(hidden, "kolejny", "kolejne", "kolejnych")}` : null;

  // --------------------------------------------------------------- text
  const text = [
    w.headline,
    "",
    w.lead,
    "",
    ...shown.flatMap((s) =>
      s.items.length
        ? [
            [s.name ? `Zestaw: ${s.name}` : "Zestaw", s.meta].filter(Boolean).join(" · "),
            ...s.items.map(
              (i) =>
                `- ${oneLine(i.title, 120)}${i.version > 1 ? ` (wersja ${i.version})` : ""}${
                  i.request?.trim() ? `\n  Twoje uwagi: ${oneLine(i.request, 160)}` : ""
                }`
            ),
            "",
          ]
        : []
    ),
    ...(more ? [more, ""] : []),
    ...(link ? [`${w.cta}: ${link}`, ""] : []),
    w.why,
    input.footer,
  ].join("\n");

  // --------------------------------------------------------------- html
  const itemRow = (i: ClientMailItem, last: boolean) => `
            <tr><td class="k-line" style="padding:12px 16px;${last ? "" : "border-bottom:1px solid #e9ecf1;"}">
              <div class="k-ink" style="font-size:15px;font-weight:600;line-height:1.4;color:#16191f">${esc(oneLine(i.title, 120))}${
                i.version > 1
                  ? ` <span class="k-chip" style="display:inline-block;margin-left:4px;padding:1px 8px;border-radius:999px;background:#eef0f4;color:#4a5160;font-size:12px;font-weight:600;vertical-align:1px">wersja ${i.version}</span>`
                  : ""
              }</div>${
                i.request?.trim()
                  ? `
              <div class="k-quote" style="margin-top:8px;padding:8px 12px;border-radius:10px;background:#f4f1ea;color:#4a4e55;font-size:13px;line-height:1.5"><span style="font-weight:600">Twoje uwagi:</span> ${esc(oneLine(i.request, 160))}</div>`
                  : ""
              }
            </td></tr>`;

  const sectionHtml = shown
    .filter((s) => s.items.length)
    .map(
      (s) => `
      <tr><td class="k-px" style="padding:18px 28px 0">
        <div class="k-muted" style="font-size:13px;line-height:1.4;color:#5d6472;margin:0 0 8px"><span class="k-ink" style="font-weight:600;color:#16191f">${esc(
          s.name ? oneLine(s.name, 80) : "Zestaw projektów"
        )}</span>${s.meta ? ` · ${esc(s.meta)}` : ""}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="k-panel" style="background:#f7f8fa;border:1px solid #e9ecf1;border-radius:14px;border-collapse:separate">
          ${s.items.map((i, n) => itemRow(i, n === s.items.length - 1)).join("")}
        </table>
      </td></tr>`
    )
    .join("");

  const preheader = esc(`${w.headline}. ${w.lead}`);
  const html = `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(subject)}</title>
<style>${DARK_CSS}
</style>
</head>
<body class="k-bg" style="margin:0;padding:0;background:#f1f2f4;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="k-bg" style="background:#f1f2f4">
<tr><td align="center" style="padding:24px 10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="k-card" style="max-width:560px;background:#ffffff;border:1px solid #e4e6eb;border-radius:18px;border-collapse:separate;overflow:hidden">
  ${input.brandRows ?? ""}
  <tr><td class="k-px" style="padding:26px 28px 0">
    <div class="k-kick" style="font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#a4561b">${esc(w.kicker)} · ${esc(client)}</div>
    <div class="k-head k-ink" style="margin-top:8px;font-size:23px;line-height:1.25;font-weight:700;letter-spacing:-0.3px;color:#16191f">${esc(w.headline)}</div>
    <div class="k-muted" style="margin-top:10px;font-size:15px;line-height:1.55;color:#4a5160">${esc(w.lead)}</div>
  </td></tr>
  ${sectionHtml}
  ${
    more
      ? `<tr><td class="k-px k-muted" style="padding:10px 28px 0;font-size:13px;color:#5d6472">${esc(more)} w panelu</td></tr>`
      : ""
  }
  ${
    link
      ? `<tr><td class="k-px" style="padding:22px 28px 0">
    <a href="${esc(link)}" style="display:inline-block;background:${button.bg};color:${button.fg};text-decoration:none;font-weight:600;font-size:15px;line-height:1;padding:14px 24px;border-radius:999px">${esc(w.cta)}</a>
  </td></tr>`
      : ""
  }
  <tr><td class="k-px k-faint" style="padding:24px 28px 24px;font-size:12px;line-height:1.6;color:#8a919d">${esc(w.why)}<br><span>${esc(input.footer)}</span></td></tr>
</table>
</td></tr></table>
</body></html>`;

  return { subject, text, html };
}

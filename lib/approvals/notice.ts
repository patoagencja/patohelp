// The agency's e-mail when a client decides on a design in "Do akceptacji".
// Pure and import-free (unit tests run it under Node's type stripping).
// Everything that came from a person (titles, the comment, names) is escaped
// here, because it ends up inside HTML.

export interface DecisionNoticeInput {
  clientName: string;
  title: string;
  batchName: string | null;
  decision: "approved" | "changes_requested";
  comment: string | null;
  /** "ania@firma.pl", "Link z hasłem"; null = unknown. */
  decidedBy: string | null;
  /** Absolute link to the client's "Do akceptacji" tab; null = no button. */
  link: string | null;
  /** How many designs of this client still wait after this decision. */
  stillPending: number;
  /** 2+ for a corrected version (shown as "wersja 2"); omitted = 1. */
  version?: number;
}

export interface DecisionNotice {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Subject lines are one line and short: mail clients cut them anyway.
function oneLine(s: string, max: number): string {
  const v = s.replace(/\s+/g, " ").trim();
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v;
}

function plProjects(n: number): string {
  const last = n % 10;
  const lastTwo = n % 100;
  if (n === 1) return "1 projekt";
  return `${n} ${last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? "projekty" : "projektów"}`;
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

export function decisionNotice(input: DecisionNoticeInput): DecisionNotice {
  const approved = input.decision === "approved";
  const client = oneLine(input.clientName, 60);
  const version = input.version && input.version > 1 ? input.version : null;
  const title = oneLine(input.title, 80);
  const v = version ? ` (wersja ${version})` : "";
  const subject = approved
    ? `${client}: zaakceptowano „${title}”${v}`
    : `${client}: poprawki do „${title}”${v}`;
  const link = safeLink(input.link);
  const comment = input.comment?.trim() || null;
  const who = input.decidedBy?.trim() || null;
  const waiting =
    input.stillPending > 0 ? `Czeka jeszcze: ${plProjects(input.stillPending)}.` : "Nic więcej nie czeka na decyzję.";

  const text = [
    // "Klient X" rather than "X zaakceptował": the client is a company, and
    // the noun keeps the verb's form right whoever clicked.
    approved
      ? `Klient ${input.clientName} zaakceptował projekt „${input.title}”${v}.`
      : `Klient ${input.clientName} prosi o poprawki w projekcie „${input.title}”${v}.`,
    input.batchName ? `Zestaw: ${input.batchName}` : null,
    who ? `Decyzja: ${who}` : null,
    comment ? `\n${approved ? "Uwagi" : "Co poprawić"}:\n${comment}\n` : null,
    waiting,
    link ? `\nZobacz w panelu: ${link}` : null,
  ]
    .filter((l): l is string => l != null)
    .join("\n");

  const band = approved ? "#3f7a26" : "#b4531f";
  const badge = approved ? "Zaakceptowane" : "Poprawki";
  const lead = approved ? "Klient zaakceptował projekt" : "Klient prosi o poprawki";
  const commentHtml = comment
    ? `<tr><td style="padding:0 28px 8px">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#7a7f87;margin-bottom:6px">${approved ? "Uwagi" : "Co poprawić"}</div>
        <div style="background:#f6f4ef;border-left:3px solid ${band};border-radius:10px;padding:14px 16px;font-size:15px;line-height:1.55;color:#1d1e21;white-space:pre-line">${esc(comment)}</div>
      </td></tr>`
    : "";
  const button = link
    ? `<tr><td style="padding:16px 28px 4px">
        <a href="${esc(link)}" style="display:inline-block;background:#1d1e21;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px">Otwórz „Do akceptacji”</a>
      </td></tr>`
    : "";

  const html = `
  <div style="background:#f1efe9;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e7e4dc;border-radius:18px;border-collapse:separate;overflow:hidden">
      <tr>
        <td style="padding:24px 28px 6px">
          <span style="display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;color:#ffffff;background:${band}">${badge}</span>
          <div style="font-size:13px;color:#7a7f87;margin-top:14px">${esc(input.clientName)} · ${lead}</div>
          <div style="font-size:21px;font-weight:700;letter-spacing:-0.3px;color:#1d1e21;margin-top:4px;line-height:1.3">${esc(input.title)}${
            version ? ` <span style="font-size:14px;font-weight:600;color:#7a7f87">· wersja ${version}</span>` : ""
          }</div>
          ${input.batchName ? `<div style="font-size:13px;color:#7a7f87;margin-top:4px">Zestaw: ${esc(input.batchName)}</div>` : ""}
          ${who ? `<div style="font-size:13px;color:#7a7f87;margin-top:2px">Decyzja: ${esc(who)}</div>` : ""}
        </td>
      </tr>
      <tr><td style="height:14px"></td></tr>
      ${commentHtml}
      <tr><td style="padding:8px 28px 0;font-size:14px;color:#4a4e55">${esc(waiting)}</td></tr>
      ${button}
      <tr>
        <td style="padding:22px 28px 22px;color:#9aa0a8;font-size:12px;line-height:1.6">
          Wysłane automatycznie, gdy klient podjął decyzję w panelu.
        </td>
      </tr>
    </table>
  </div>`;

  return { subject, text, html };
}

export interface BatchDecisionNoticeInput {
  clientName: string;
  batchName: string | null;
  /** The designs approved in one go, in sending order. */
  titles: string[];
  decidedBy: string | null;
  link: string | null;
  stillPending: number;
}

/** The agency's single e-mail when the client approves a whole zestaw at once. */
export function batchDecisionNotice(input: BatchDecisionNoticeInput): DecisionNotice {
  const client = oneLine(input.clientName, 60);
  const n = input.titles.length;
  const what = plProjects(n);
  const subject = input.batchName
    ? `${client}: zaakceptowano zestaw „${oneLine(input.batchName, 60)}” (${what})`
    : `${client}: zaakceptowano ${what} naraz`;
  const link = safeLink(input.link);
  const who = input.decidedBy?.trim() || null;
  const waiting =
    input.stillPending > 0 ? `Czeka jeszcze: ${plProjects(input.stillPending)}.` : "Nic więcej nie czeka na decyzję.";
  const shown = input.titles.slice(0, 12);
  const rest = n - shown.length;

  const text = [
    `Klient ${input.clientName} zaakceptował cały zestaw${input.batchName ? ` „${input.batchName}”` : ""}: ${what}.`,
    who ? `Decyzja: ${who}` : null,
    "",
    ...shown.map((t) => `- ${t}`),
    rest > 0 ? `- i ${rest} więcej` : null,
    "",
    waiting,
    link ? `\nZobacz w panelu: ${link}` : null,
  ]
    .filter((l): l is string => l != null)
    .join("\n");

  const band = "#3f7a26";
  const list = shown
    .map(
      (t, i) =>
        `<tr><td style="padding:10px 14px;${i < shown.length - 1 || rest > 0 ? "border-bottom:1px solid #ebe8e0;" : ""}font-size:14px;color:#1d1e21">${esc(t)}</td></tr>`
    )
    .join("");
  const restRow = rest > 0 ? `<tr><td style="padding:10px 14px;font-size:13px;color:#7a7f87">i ${rest} więcej</td></tr>` : "";
  const button = link
    ? `<tr><td style="padding:16px 28px 4px">
        <a href="${esc(link)}" style="display:inline-block;background:#1d1e21;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px">Otwórz „Do akceptacji”</a>
      </td></tr>`
    : "";

  const html = `
  <div style="background:#f1efe9;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e7e4dc;border-radius:18px;border-collapse:separate;overflow:hidden">
      <tr>
        <td style="padding:24px 28px 6px">
          <span style="display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;color:#ffffff;background:${band}">Zaakceptowany cały zestaw</span>
          <div style="font-size:13px;color:#7a7f87;margin-top:14px">${esc(input.clientName)} · ${esc(what)}</div>
          <div style="font-size:21px;font-weight:700;letter-spacing:-0.3px;color:#1d1e21;margin-top:4px;line-height:1.3">${esc(input.batchName ?? "Zestaw bez nazwy")}</div>
          ${who ? `<div style="font-size:13px;color:#7a7f87;margin-top:2px">Decyzja: ${esc(who)}</div>` : ""}
        </td>
      </tr>
      <tr><td style="padding:14px 28px 8px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f4ef;border-radius:12px;border-collapse:separate">${list}${restRow}</table>
      </td></tr>
      <tr><td style="padding:8px 28px 0;font-size:14px;color:#4a4e55">${esc(waiting)}</td></tr>
      ${button}
      <tr>
        <td style="padding:22px 28px 22px;color:#9aa0a8;font-size:12px;line-height:1.6">
          Wysłane automatycznie, gdy klient zaakceptował zestaw w panelu.
        </td>
      </tr>
    </table>
  </div>`;

  return { subject, text, html };
}

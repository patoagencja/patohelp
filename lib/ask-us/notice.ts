// The agency's e-mail when a client asks a question with "Zapytaj nas".
// Pure and import-free (unit tests run it under Node's type stripping).
// Everything that came from a person (the question, names, the card's
// label) is escaped here, because it ends up inside HTML.

export interface QuestionNoticeInput {
  clientName: string;
  question: string;
  /** "ania@firma.pl", "Link z hasłem"; null = unknown. */
  askedBy: string | null;
  /** "Reklamy · Kampania: Wiosna (Meta) · Ostatnie 7 dni". */
  context: string;
  /** Absolute link to the place the question came from; null = no button. */
  link: string | null;
  /** Absolute link to "Pytania klientów"; null = left out. */
  inboxLink: string | null;
}

export interface QuestionNotice {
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

function safeLink(link: string | null): string | null {
  if (!link) return null;
  try {
    const url = new URL(link);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function questionNotice(input: QuestionNoticeInput): QuestionNotice {
  const client = oneLine(input.clientName, 60);
  const subject = `Pytanie od ${client}: „${oneLine(input.question, 70)}”`;
  const link = safeLink(input.link);
  const inbox = safeLink(input.inboxLink);
  const who = input.askedBy?.trim() || null;
  const question = input.question.trim();

  const text = [
    // "Klient X" rather than "X zapytał": the client is a company, and the
    // noun keeps the verb's form right whoever typed.
    `Klient ${input.clientName} zadał pytanie w panelu:`,
    "",
    question,
    "",
    `Dotyczy: ${input.context}`,
    who ? `Pyta: ${who}` : null,
    link ? `\nOtwórz to miejsce w panelu: ${link}` : null,
    inbox ? `Wszystkie pytania klientów: ${inbox}` : null,
    "\nOdpowiedz klientowi jak zwykle (mail, telefon), a potem oznacz pytanie jako „Odpisaliśmy” w panelu.",
  ]
    .filter((l): l is string => l != null)
    .join("\n");

  const button = link
    ? `<tr><td style="padding:18px 28px 4px">
        <a href="${esc(link)}" style="display:inline-block;background:#1d1e21;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px">Otwórz to miejsce w panelu</a>
      </td></tr>`
    : "";
  const inboxRow = inbox
    ? `<tr><td style="padding:12px 28px 0;font-size:13px"><a href="${esc(inbox)}" style="color:#4a4e55">Wszystkie pytania klientów</a></td></tr>`
    : "";

  const html = `
  <div style="background:#f1efe9;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e7e4dc;border-radius:18px;border-collapse:separate;overflow:hidden">
      <tr>
        <td style="padding:24px 28px 6px">
          <span style="display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;color:#ffffff;background:#2d5fa8">Pytanie</span>
          <div style="font-size:13px;color:#7a7f87;margin-top:14px">${esc(input.clientName)} · pytanie z panelu</div>
        </td>
      </tr>
      <tr><td style="padding:10px 28px 8px">
        <div style="background:#f6f4ef;border-left:3px solid #2d5fa8;border-radius:10px;padding:14px 16px;font-size:16px;line-height:1.55;color:#1d1e21;white-space:pre-line">${esc(question)}</div>
      </td></tr>
      <tr><td style="padding:8px 28px 0;font-size:13px;line-height:1.6;color:#4a4e55">
        <div><span style="color:#7a7f87">Dotyczy:</span> ${esc(input.context)}</div>
        ${who ? `<div><span style="color:#7a7f87">Pyta:</span> ${esc(who)}</div>` : ""}
      </td></tr>
      ${button}
      ${inboxRow}
      <tr>
        <td style="padding:22px 28px 22px;color:#9aa0a8;font-size:12px;line-height:1.6">
          Odpowiedz klientowi jak zwykle (mail, telefon), a potem oznacz pytanie jako „Odpisaliśmy” w panelu agencji.
        </td>
      </tr>
    </table>
  </div>`;

  return { subject, text, html };
}

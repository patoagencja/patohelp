// The login-link e-mail, sent by the app itself (Resend) instead of
// Supabase's plain default. Table layout and inline styles: e-mail clients
// ignore <style> blocks and most modern CSS. Import-free (unit tests).

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const HEX_RE = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown): string | null => (typeof v === "string" && HEX_RE.test(v) ? v.toLowerCase() : null);

/** https and not SVG (mail clients don't show SVG), else null. */
function mailLogo(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 500 || /\s/.test(v)) return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname && !/\.svgz?$/i.test(url.pathname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The client's look on an invitation (lib/notify/email-brand.ts EmailBrand). */
export interface InviteBrand {
  logoUrl: string | null;
  accent: string | null;
  onAccent: string | null;
  link: string | null;
}

export function buildLoginEmail({
  link,
  email,
  minutesValid = 60,
  invite,
}: {
  link: string;
  email: string;
  minutesValid?: number;
  /**
   * The agency's invitation ("Dostęp do panelu") instead of a requested
   * link. With `brand` it wears the client's logo and colour: the panel is
   * theirs, the mail about it should look it.
   */
  invite?: { clientName: string; loginUrl: string; brand?: InviteBrand | null };
}): { subject: string; html: string; text: string } {
  const href = esc(link);
  const valid = minutesValid >= 60 && minutesValid % 60 === 0 ? `${minutesValid / 60} godz.` : `${minutesValid} min`;
  // Re-validated here: the values land in attributes and styles.
  const logo = mailLogo(invite?.brand?.logoUrl);
  const accent = hex(invite?.brand?.accent);
  const onAccent = accent ? hex(invite?.brand?.onAccent) : null;
  const linkColor = hex(invite?.brand?.link) ?? "#4d7a22";
  const branded = Boolean(invite && (logo || (accent && onAccent)));
  const button = accent && onAccent ? { bg: accent, fg: onAccent } : { bg: "#16171a", fg: "#ffffff" };
  const subject = invite
    ? branded
      ? `Zaproszenie do panelu wyników ${invite.clientName}`
      : `Zaproszenie do panelu Kaleido - ${invite.clientName}`
    : "Twój link do panelu Kaleido";
  const heading = invite ? "Masz dostęp do swojego panelu" : "Zaloguj się jednym kliknięciem";
  const intro = invite
    ? `Zespół Pato zaprosił adres <b style="color:#16171a">${esc(email)}</b> do panelu ${esc(invite.clientName)}: wyniki reklam i strony w jednym miejscu. Bez hasła - wystarczy kliknąć.`
    : `Ktoś (mamy nadzieję, że Ty) poprosił o link do panelu dla adresu <b style="color:#16171a">${esc(email)}</b>. Bez hasła - wystarczy kliknąć.`;
  // An invitation is often opened days later, after the link has expired:
  // say where a fresh one comes from (the login page lets invited addresses in).
  const later = invite
    ? `Link wygasł? Wejdź na ${invite.loginUrl}, wpisz ten adres e-mail i kliknij link, który przyjdzie.`
    : null;
  const text = [
    invite ? `Zespół Pato zaprosił Cię do panelu ${invite.clientName} w Kaleido:` : "Zaloguj się do panelu Kaleido:",
    link,
    "",
    `Link działa ${valid} i tylko raz.${later ? ` ${later}` : ""} Jeśli to nie Ty prosiłeś o logowanie, zignoruj tę wiadomość - bez kliknięcia nikt nie wejdzie na Twoje konto.`,
    "",
    "Kaleido · patoagencja",
  ].join("\n");

  const html = `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f2ee;-webkit-text-size-adjust:100%">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">Kliknij, aby zalogować się do panelu - link działa ${esc(valid)}.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f2ee;padding:32px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e6e4dd;border-radius:24px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
        <tr>
          ${
            branded && invite
              ? `<td style="background:#ffffff;padding:26px 32px 22px;border-bottom:1px solid #eeece6">
            ${
              logo
                ? `<img src="${esc(logo)}" alt="${esc(invite.clientName)}" width="160" height="40" style="display:block;width:auto;max-width:200px;height:40px;border:0;outline:none;text-decoration:none">`
                : `<div style="font-size:20px;font-weight:700;letter-spacing:-0.3px;color:#16171a">${esc(invite.clientName)}</div>`
            }
            <div style="height:3px;width:56px;margin-top:18px;border-radius:3px;background:${accent ?? "#a9d97a"}"></div>
          </td>`
              : `<td style="background:#16171a;padding:28px 32px 26px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
              <td style="font-size:20px;font-weight:700;letter-spacing:-0.3px;color:#ffffff">Kaleido</td>
              <td align="right" style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#a9d97a">panel klienta</td>
            </tr></table>
            <div style="height:3px;width:56px;margin-top:18px;border-radius:3px;background:#a9d97a"></div>
          </td>`
          }
        </tr>
        <tr>
          <td style="padding:34px 32px 8px">
            <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.4px;color:#16171a">${heading}</h1>
            <p style="margin:0;font-size:15px;line-height:1.6;color:#4a4b50">${intro}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:26px 32px 8px">
            <table role="presentation" cellpadding="0" cellspacing="0"><tr>
              <td style="border-radius:999px;background:${button.bg}">
                <a href="${href}" style="display:inline-block;padding:15px 30px;font-size:15px;font-weight:600;color:${button.fg};text-decoration:none;border-radius:999px">Otwórz panel &rarr;</a>
              </td>
            </tr></table>
          </td>
        </tr>
        <tr>
          <td style="padding:18px 32px 6px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f8f1;border-radius:16px">
              <tr><td style="padding:14px 18px;font-size:13px;line-height:1.55;color:#4a4b50">
                Link działa <b style="color:#16171a">${esc(valid)}</b> i&nbsp;tylko raz. Możesz go otworzyć na telefonie albo komputerze.${later ? `<br>${esc(later)}` : ""}
              </td></tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 30px">
            <p style="margin:0 0 6px;font-size:12px;line-height:1.5;color:#8a8b90">Przycisk nie działa? Skopiuj ten adres do przeglądarki:</p>
            <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all"><a href="${href}" style="color:${linkColor};text-decoration:underline">${href}</a></p>
          </td>
        </tr>
        <tr>
          <td style="border-top:1px solid #eeece6;padding:18px 32px 22px;font-size:12px;line-height:1.55;color:#8a8b90">
            Nie prosiłeś o logowanie? Zignoruj tę wiadomość - bez kliknięcia w link nikt nie wejdzie na Twoje konto.<br>
            <span style="color:#b0b1b5">Kaleido · przygotowane przez patoagencja</span>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

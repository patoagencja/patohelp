// Notification senders. Both channels are best-effort: if the relevant env
// vars are missing the send is skipped (returns false) so the cron degrades
// gracefully until credentials are configured.

import { KALEIDO_FOOTER, NO_EMAIL_BRAND, brandHeaderRows, type EmailBrand } from "@/lib/notify/email-brand";

export interface AlertItem {
  key: string;
  title: string;
  detail: string;
  /**
   * For the agency: ids, status codes, policy reasons (account problems).
   * A muted line under the detail; the alert e-mails go to the agency.
   */
  note?: string;
  scope: string;
  critical?: boolean;
  /** Good news (a goal reached): green row, never counted as a problem. */
  success?: boolean;
}

// Escape for Telegram/HTML parse mode (only these three matter for HTML mode).
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The dimension-stuffed campaign names ("CLIENT-A | BRAND | GOODS | ...") are long;
// keep them readable by collapsing runs of separators and trimming length.
const tidyScope = (s: string) => {
  const clean = s.replace(/\s*\|\s*/g, " · ").trim();
  return clean.length > 64 ? `${clean.slice(0, 61)}…` : clean;
};

// Titles sometimes carry a leading status emoji; strip it so our own icon
// tile is the only glyph.
const stripLeadEmoji = (s: string) =>
  s.replace(/^(?:🚨|📈|📊|🔴|🟡|🟢|⬆️|⬇️|🔻|▲|▼)\s*/u, "").trim();

/**
 * Build plaintext + email HTML + Telegram HTML digests (critical first).
 * `brand`: the client's logo strip and accent line on top of the e-mail; the
 * coloured header band stays the severity colour (a red brand must not read
 * as "PILNE").
 */
export function buildDigest(clientName: string, items: AlertItem[], brand: EmailBrand = NO_EMAIL_BRAND) {
  // Critical first, good news last.
  const rank = (i: AlertItem) => (i.critical ? 0 : i.success ? 2 : 1);
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  const hasCritical = sorted.some((i) => i.critical);
  // Only goals reached: a congratulation, not an "Alerty" mail.
  const allSuccess = sorted.length > 0 && sorted.every((i) => i.success);
  const problems = sorted.filter((i) => !i.success).length;

  // Plaintext (WhatsApp / fallback).
  const lines = sorted.map(
    (i) =>
      `${i.critical ? "🚨 " : i.success ? "✅ " : "• "}${i.title} - ${i.scope}: ${i.detail}${
        i.note ? ` (Szczegóły: ${i.note})` : ""
      }`
  );
  const text = `${hasCritical ? "PILNE - " : ""}${allSuccess ? "Cele osiągnięte" : "Alerty"} dla ${clientName} (${
    sorted.length
  }):\n\n${lines.join("\n")}`;

  // Email HTML - table-based, inline styles (email-client safe): a coloured
  // header band, then one row per alert with an icon tile, title/scope/detail
  // and a severity pill.
  const headerBg = hasCritical ? "#dc2626" : allSuccess ? "#16a34a" : "#4f46e5";
  const rowsHtml = sorted
    .map((i) => {
      const icon = i.critical ? "🚨" : i.success ? "✅" : "⚠️";
      const tileBg = i.critical ? "#fee2e2" : i.success ? "#dcfce7" : "#eef2ff";
      const pillBg = i.critical ? "#dc2626" : i.success ? "#16a34a" : "#f59e0b";
      const pillText = i.critical ? "Pilne" : i.success ? "Cel osiągnięty" : "Ważne";
      return `
        <tr>
          <td style="padding:0 24px">
            <table role="presentation" width="100%" style="border-collapse:collapse">
              <tr>
                <td width="52" valign="top" style="padding:16px 0">
                  <div style="width:38px;height:38px;border-radius:10px;background:${tileBg};text-align:center;line-height:38px;font-size:18px">${icon}</div>
                </td>
                <td valign="top" style="padding:16px 0 16px 12px;border-bottom:1px solid #f1f5f9">
                  <div style="font-weight:700;font-size:15px;color:#0f172a">${esc(stripLeadEmoji(i.title))}</div>
                  <div style="color:#64748b;font-size:12px;margin-top:2px">${esc(tidyScope(i.scope))}</div>
                  <div style="color:#334155;font-size:13px;margin-top:6px;line-height:1.5">${esc(i.detail)}</div>${
                    i.note
                      ? `
                  <div style="color:#64748b;font-size:12px;margin-top:6px;line-height:1.5;word-break:break-word"><b>Szczegóły:</b> ${esc(i.note)}</div>`
                      : ""
                  }
                </td>
                <td valign="top" align="right" style="padding:16px 0;border-bottom:1px solid #f1f5f9;white-space:nowrap">
                  <span style="display:inline-block;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:700;color:#ffffff;background:${pillBg}">${pillText}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>`;
    })
    .join("");

  const html = `
  <div style="background:#f1f5f9;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;border-collapse:separate;overflow:hidden">
      ${brandHeaderRows(brand, clientName, 24)}
      <tr>
        <td style="background:${headerBg};padding:22px 24px;color:#ffffff">
          <div style="font-size:19px;font-weight:800;letter-spacing:-0.2px">${hasCritical ? "🚨 PILNE · " : allSuccess ? "🎯 " : "📊 "}${allSuccess ? "Cel osiągnięty" : "Alerty"} - ${esc(clientName)}</div>
          <div style="font-size:13px;margin-top:4px;color:#ffffff;opacity:0.9">${
            allSuccess
              ? `Osiągnięte cele: ${sorted.length}`
              : `Do sprawdzenia: ${problems}${sorted.length > problems ? ` · osiągnięte cele: ${sorted.length - problems}` : ""}`
          }</div>
        </td>
      </tr>
      ${rowsHtml}
      <tr>
        <td style="padding:16px 24px;text-align:center;color:#94a3b8;font-size:12px;line-height:1.6;border-top:1px solid #f1f5f9">
          Wysłane automatycznie.<br>
          <span style="color:#b6bfcc">${KALEIDO_FOOTER}</span>
        </td>
      </tr>
    </table>
  </div>`;

  // Telegram HTML (parse_mode=HTML): compact, scannable. Two lines per item -
  // bold title (already carries the key number) + dimmed short campaign name.
  // The full sentence lives in the email/panel; on a phone it's just noise.
  const TG_MAX = 10;

  const tgHeader = hasCritical
    ? `🚨 <b>PILNE - Alerty ${esc(clientName)}</b>`
    : allSuccess
      ? `🎯 <b>Cel osiągnięty - ${esc(clientName)}</b>`
      : `📊 <b>Alerty - ${esc(clientName)}</b>`;

  const tgBody = sorted
    .slice(0, TG_MAX)
    .map((i) => {
      const icon = i.critical ? "🔴" : i.success ? "✅" : "🟡";
      const scope = tidyScope(i.scope);
      const scopeLine =
        scope && scope !== "Całe konto"
          ? `\n<i>${esc(scope)}</i>`
          : scope === "Całe konto"
            ? `\n<i>Całe konto</i>`
            : "";
      return `${icon} <b>${esc(stripLeadEmoji(i.title))}</b>${scopeLine}`;
    })
    .join("\n\n");

  const more = sorted.length > TG_MAX ? `\n\n… i ${sorted.length - TG_MAX} więcej` : "";
  const telegram = `${tgHeader}  ·  ${sorted.length}\n\n${tgBody}${more}`;

  return { text, html, telegram };
}

export interface SendResult {
  ok: boolean;
  error?: string;
}

/** Send an email via Resend. Needs RESEND_API_KEY + NOTIFY_FROM_EMAIL. */
export async function sendEmail(
  to: string[],
  subject: string,
  html: string,
  /** Plain-text part (spam filters and text-only clients like having one). */
  text?: string
): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.NOTIFY_FROM_EMAIL;
  if (!key) return { ok: false, error: "Brak RESEND_API_KEY (dodaj na Vercelu + redeploy)" };
  if (!from) return { ok: false, error: "Brak NOTIFY_FROM_EMAIL (dodaj na Vercelu + redeploy)" };
  if (to.length === 0) return { ok: false, error: "Brak adresów odbiorców w panelu" };

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to, subject, html, ...(text ? { text } : {}) }),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error("[notify] resend failed", res.status, body);
    return { ok: false, error: `Resend ${res.status}: ${body.slice(0, 200)}` };
  }
  return { ok: true };
}

/**
 * Send a WhatsApp message via the Cloud API. Needs WHATSAPP_TOKEN +
 * WHATSAPP_PHONE_NUMBER_ID. Uses a plain text message (works inside a 24h
 * session / with test numbers); proactive delivery to new numbers requires an
 * approved template — swap `type:text` for `type:template` once one exists.
 */
export async function sendWhatsApp(
  numbers: string[],
  text: string
): Promise<SendResult> {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token) return { ok: false, error: "Brak WHATSAPP_TOKEN" };
  if (!phoneId) return { ok: false, error: "Brak WHATSAPP_PHONE_NUMBER_ID" };
  if (numbers.length === 0) return { ok: false, error: "Brak numerów odbiorców" };

  let anyOk = false;
  for (const to of numbers) {
    try {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${phoneId}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: to.replace(/[^\d]/g, ""),
            type: "text",
            text: { body: text },
          }),
          cache: "no-store",
        }
      );
      if (res.ok) anyOk = true;
      else
        console.error(
          "[notify] whatsapp failed",
          to,
          res.status,
          await res.text().catch(() => "")
        );
    } catch (err) {
      console.error("[notify] whatsapp error", to, err);
    }
  }
  return { ok: anyOk, error: anyOk ? undefined : "Wysyłka WhatsApp nie powiodła się" };
}

/**
 * Send a Telegram message via the Bot API. Needs TELEGRAM_BOT_TOKEN and at least
 * one chat id (personal chat or a group the bot was added to). Free, instant,
 * and works proactively with no template/verification - ideal for urgent
 * budget-spike alerts.
 */
export async function sendTelegram(
  chatIds: string[],
  text: string
): Promise<SendResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token)
    return { ok: false, error: "Brak TELEGRAM_BOT_TOKEN (dodaj na Vercelu + redeploy)" };
  if (chatIds.length === 0)
    return { ok: false, error: "Brak chat ID w panelu" };

  let anyOk = false;
  const errors: string[] = [];
  for (const chatId of chatIds) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId.trim(),
            text,
            parse_mode: "HTML",
            disable_web_page_preview: true,
          }),
          cache: "no-store",
        }
      );
      if (res.ok) anyOk = true;
      else {
        const body = await res.text().catch(() => "");
        errors.push(`${chatId}: ${res.status} ${body.slice(0, 120)}`);
        console.error("[notify] telegram failed", chatId, res.status, body);
      }
    } catch (err) {
      errors.push(`${chatId}: ${String(err)}`);
      console.error("[notify] telegram error", chatId, err);
    }
  }
  return {
    ok: anyOk,
    error: anyOk ? undefined : errors.join(" · ") || "Wysyłka Telegram nie powiodła się",
  };
}

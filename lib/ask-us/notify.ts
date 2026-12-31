import type { SupabaseClient } from "@supabase/supabase-js";

import { questionNotice } from "@/lib/ask-us/notice";
import { appOrigin } from "@/lib/ask-us/rules";
import { sendEmail } from "@/lib/notify/send";

// A question must never wait long on the mail: the client sees "Wysłane" as
// soon as the row is saved; the e-mail is a courtesy on top.
const MAIL_TIMEOUT_MS = 8_000;

export interface QuestionMail {
  clientId: string;
  clientName: string;
  question: string;
  askedBy: string | null;
  /** "Przegląd · Wydatki · Ostatnie 30 dni". */
  context: string;
  /** "/nordwood?range=30d": made absolute here with NEXT_PUBLIC_APP_URL. */
  path: string;
}

/**
 * E-mail the agency about a client's question. Best effort: skipped silently
 * when mail isn't configured (RESEND_API_KEY + NOTIFY_FROM_EMAIL) or nobody
 * at the agency is on file; never throws. Recipients are the same as for the
 * creative approvals and other agency FYIs (agencyRecipientsFor):
 * AGENCY_NOTIFY_EMAIL, else the agency addresses on this client's lists.
 * Returns whether a mail went out.
 */
export async function notifyAgencyOfQuestion(admin: SupabaseClient, mail: QuestionMail): Promise<boolean> {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFY_FROM_EMAIL) return false;
  const send = async () => {
    // Loaded only when a mail is due: the module also carries the Meta and
    // Google listing code of the access reminders.
    const { agencyRecipientsFor } = await import("@/lib/connections/remind");
    const recipients = await agencyRecipientsFor(admin, mail.clientId);
    if (!recipients.length) return false;
    const origin = appOrigin(process.env.NEXT_PUBLIC_APP_URL);
    const notice = questionNotice({
      clientName: mail.clientName,
      question: mail.question,
      askedBy: mail.askedBy,
      context: mail.context,
      link: origin ? `${origin}${mail.path}` : null,
      inboxLink: origin ? `${origin}/clients#pytania` : null,
    });
    const res = await sendEmail(recipients, notice.subject, notice.html, notice.text);
    if (!res.ok) console.error("[ask-us] agency mail failed", res.error);
    return res.ok;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      send(),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), MAIL_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    console.error("[ask-us] agency mail failed", err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

import type { SupabaseClient } from "@supabase/supabase-js";

import { decisionNotice } from "@/lib/approvals/notice";
import { sendEmail } from "@/lib/notify/send";

// A decision must never wait long on the mail: the client sees "sent" as
// soon as the row is saved; the e-mail is a courtesy on top.
const MAIL_TIMEOUT_MS = 8_000;

export interface DecisionMail {
  clientId: string;
  clientName: string;
  clientSlug: string;
  title: string;
  batchName: string | null;
  decision: "approved" | "changes_requested";
  comment: string | null;
  decidedBy: string | null;
}

/**
 * E-mail the agency about a client's decision. Best effort: skipped silently
 * when mail isn't configured (RESEND_API_KEY + NOTIFY_FROM_EMAIL) or nobody
 * at the agency is on file; never throws. Recipients are the same as for the
 * other agency FYIs: AGENCY_NOTIFY_EMAIL, else the agency addresses on this
 * client's notification lists. Returns whether a mail went out.
 */
export async function notifyAgencyOfDecision(admin: SupabaseClient, mail: DecisionMail): Promise<boolean> {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFY_FROM_EMAIL) return false;
  const send = async () => {
    // Loaded only when a mail is due: the module also carries the Meta and
    // Google listing code of the access reminders.
    const { agencyRecipientsFor } = await import("@/lib/connections/remind");
    const [recipients, pending] = await Promise.all([
      agencyRecipientsFor(admin, mail.clientId),
      admin
        .from("creative_approvals")
        .select("id", { count: "exact" })
        .eq("client_id", mail.clientId)
        .eq("status", "pending")
        .limit(1),
    ]);
    if (!recipients.length) return false;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || null;
    const notice = decisionNotice({
      clientName: mail.clientName,
      title: mail.title,
      batchName: mail.batchName,
      decision: mail.decision,
      comment: mail.comment,
      decidedBy: mail.decidedBy,
      link: appUrl ? `${appUrl}/${encodeURIComponent(mail.clientSlug)}/akceptacja` : null,
      stillPending: pending.count ?? 0,
    });
    const res = await sendEmail(recipients, notice.subject, notice.html, notice.text);
    if (!res.ok) console.error("[approvals] agency mail failed", res.error);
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
    console.error("[approvals] agency mail failed", err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

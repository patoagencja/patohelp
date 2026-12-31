import type { SupabaseClient } from "@supabase/supabase-js";

import { batchDecisionNotice, decisionNotice, type DecisionNotice } from "@/lib/approvals/notice";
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
  /** 2+ for a corrected version. */
  version?: number;
}

export interface BatchDecisionMail {
  clientId: string;
  clientName: string;
  clientSlug: string;
  batchName: string | null;
  titles: string[];
  decidedBy: string | null;
}

const panelLink = (slug: string) => {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || null;
  return appUrl ? `${appUrl}/${encodeURIComponent(slug)}/akceptacja` : null;
};

/**
 * Send one agency e-mail about a client's decision. Best effort: skipped
 * silently when mail isn't configured (RESEND_API_KEY + NOTIFY_FROM_EMAIL)
 * or nobody at the agency is on file; never throws, never waits longer than
 * MAIL_TIMEOUT_MS. Recipients are the same as for the other agency FYIs:
 * AGENCY_NOTIFY_EMAIL, else the agency addresses on this client's
 * notification lists. Returns whether a mail went out.
 */
async function mailAgency(
  admin: SupabaseClient,
  clientId: string,
  build: (stillPending: number) => DecisionNotice
): Promise<boolean> {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFY_FROM_EMAIL) return false;
  const send = async () => {
    // Loaded only when a mail is due: the module also carries the Meta and
    // Google listing code of the access reminders.
    const { agencyRecipientsFor } = await import("@/lib/connections/remind");
    const [recipients, pending] = await Promise.all([
      agencyRecipientsFor(admin, clientId),
      admin
        .from("creative_approvals")
        .select("id", { count: "exact" })
        .eq("client_id", clientId)
        .eq("status", "pending")
        .limit(1),
    ]);
    if (!recipients.length) return false;
    const notice = build(pending.count ?? 0);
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

/** E-mail the agency about one decision ("Akceptuję" / "Poprawki"). */
export function notifyAgencyOfDecision(admin: SupabaseClient, mail: DecisionMail): Promise<boolean> {
  return mailAgency(admin, mail.clientId, (stillPending) =>
    decisionNotice({
      clientName: mail.clientName,
      title: mail.title,
      batchName: mail.batchName,
      decision: mail.decision,
      comment: mail.comment,
      decidedBy: mail.decidedBy,
      link: panelLink(mail.clientSlug),
      stillPending,
      version: mail.version,
    })
  );
}

/** One e-mail for "Akceptuję cały zestaw", not one per design. */
export function notifyAgencyOfBatchDecision(admin: SupabaseClient, mail: BatchDecisionMail): Promise<boolean> {
  return mailAgency(admin, mail.clientId, (stillPending) =>
    batchDecisionNotice({
      clientName: mail.clientName,
      batchName: mail.batchName,
      titles: mail.titles,
      decidedBy: mail.decidedBy,
      link: panelLink(mail.clientSlug),
      stillPending,
    })
  );
}

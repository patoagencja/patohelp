"use server";

import { formatInTimeZone } from "date-fns-tz";
import { headers } from "next/headers";

import {
  buildLeadEmail,
  clientIp,
  createThrottle,
  hashIp,
  isBotSubmit,
  leadRow,
  leadValuesFromForm,
  parseLead,
  type Lead,
  type LeadField,
  type LeadValues,
} from "@/lib/landing/lead";
import { sendEmail } from "@/lib/notify/send";
import { createAdminClient } from "@/lib/supabase/admin";

export type DemoRequestState =
  | { status: "idle" }
  | { status: "sent" }
  | { status: "invalid"; errors: Partial<Record<LeadField, string>>; values: LeadValues }
  | { status: "failed"; message: string; values: LeadValues };

const TOO_MANY = "Z tego adresu przyszło już kilka zgłoszeń. Spróbuj ponownie za godzinę.";
const FAILED = "Nie udało się wysłać zgłoszenia\u00a0- to problem po naszej stronie. Spróbuj ponownie za kilka minut.";

// Five requests an hour per address is more than any person sends; a
// script gets cut off before it floods the inbox or the table.
const throttle = createThrottle(5, 60 * 60_000);

/** True when the row landed in landing_leads (migration 0047). */
async function storeLead(lead: Lead, ipHash: string, userAgent: string | null): Promise<boolean> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.warn("[landing] lead not stored: Supabase service role is not configured");
    return false;
  }
  try {
    const { error } = await createAdminClient().from("landing_leads").insert(leadRow(lead, { ipHash, userAgent }));
    if (error) {
      console.error("[landing] lead insert failed", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[landing] lead insert failed", err);
    return false;
  }
}

/** True when the agency's inbox got it. No LEADS_NOTIFY_EMAIL = skipped, quietly. */
async function emailLead(lead: Lead): Promise<boolean> {
  const to = (process.env.LEADS_NOTIFY_EMAIL ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (to.length === 0) return false;
  try {
    const mail = buildLeadEmail(lead, formatInTimeZone(new Date(), "Europe/Warsaw", "d.MM.yyyy, HH:mm"));
    const sent = await sendEmail(to, mail.subject, mail.html, mail.text);
    if (!sent.ok) console.error("[landing] lead e-mail failed", sent.error);
    return sent.ok;
  } catch (err) {
    console.error("[landing] lead e-mail failed", err);
    return false;
  }
}

/**
 * The landing page's "Umów 15-min rozmowę" form. The request is kept twice
 * over - a row in landing_leads and an e-mail to the agency - and either one
 * is enough: the visitor sees an error only when both fail. Nothing personal
 * is logged.
 */
export async function requestDemo(_prev: DemoRequestState, formData: FormData): Promise<DemoRequestState> {
  // A filled trap: answer like a success, so the bot learns nothing.
  if (isBotSubmit(formData)) return { status: "sent" };

  const values = leadValuesFromForm(formData);
  const parsed = parseLead(values);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors, values };

  const h = headers();
  const ip = clientIp(h.get("x-forwarded-for"), h.get("x-real-ip"));
  if (throttle.hit(ip)) return { status: "failed", message: TOO_MANY, values };

  const ipHash = hashIp(ip, process.env.ENCRYPTION_KEY ?? "");
  const [stored, emailed] = await Promise.all([
    storeLead(parsed.lead, ipHash, h.get("user-agent")),
    emailLead(parsed.lead),
  ]);
  if (stored || emailed) return { status: "sent" };
  return { status: "failed", message: FAILED, values };
}

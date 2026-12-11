// The landing page's demo request (app/kaleido): the form's fields and their
// rules, the bot trap, the per-IP throttle, the stored row and the e-mail to
// the agency. Apart from the Server Action (app/kaleido/actions.ts) so the
// rules are unit-tested.
//
// Free of "@/..." imports: lib/landing/lead.test.ts runs this file directly
// under Node's type stripping (zod and node:crypto resolve as packages).

import { createHash } from "node:crypto";
import { z } from "zod";

/** The budget select, in the order shown. Values are what the table stores. */
export const BUDGET_OPTIONS = [
  { value: "do-10k", label: "do 10 tys. zł" },
  { value: "10-50k", label: "10–50 tys. zł" },
  { value: "50-200k", label: "50–200 tys. zł" },
  { value: "200k-plus", label: "powyżej 200 tys. zł" },
] as const;

export type BudgetValue = (typeof BUDGET_OPTIONS)[number]["value"];

const BUDGET_VALUES: readonly string[] = BUDGET_OPTIONS.map((o) => o.value);

export const LEAD_FIELDS = ["name", "email", "company", "website", "budget", "message"] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];

/** The form as typed - sent back on a failed submit so nothing is lost. */
export type LeadValues = Record<LeadField, string>;

/**
 * The trap: a field people never see (off-screen, out of the tab order,
 * hidden from screen readers). Bots fill every input; anything in it means
 * the submit is dropped without a word. A name no browser autofills.
 */
export const HONEYPOT_FIELD = "lp_extra";

/** Same limits as the table's checks (migration 0047). */
export const LEAD_LIMITS: Record<Exclude<LeadField, "budget">, number> = {
  name: 120,
  email: 254,
  company: 160,
  website: 300,
  message: 2000,
};

const optionalText = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, tooLong)
    .transform((v) => (v === "" ? null : v));

export const leadSchema = z.object({
  name: optionalText(LEAD_LIMITS.name, `Imię może mieć najwyżej ${LEAD_LIMITS.name} znaków.`),
  email: z
    .string()
    .trim()
    .min(1, "Podaj adres e-mail\u00a0- na niego odpiszemy.")
    .max(LEAD_LIMITS.email, "Ten adres e-mail jest za długi.")
    .email("Ten adres e-mail wygląda na niepoprawny\u00a0- sprawdź literówki.")
    .transform((v) => v.toLowerCase()),
  company: optionalText(LEAD_LIMITS.company, `Nazwa może mieć najwyżej ${LEAD_LIMITS.company} znaków.`),
  // Free text on purpose: "w budowie" or a bare domain are fine answers.
  // Never rendered as a link anywhere, so no scheme check is needed.
  website: optionalText(LEAD_LIMITS.website, `Adres strony może mieć najwyżej ${LEAD_LIMITS.website} znaków.`),
  budget: z
    .string()
    .trim()
    .refine((v) => v === "" || BUDGET_VALUES.includes(v), "Wybierz budżet z listy.")
    .transform((v) => (v === "" ? null : (v as BudgetValue))),
  message: optionalText(LEAD_LIMITS.message, `Wiadomość może mieć najwyżej ${LEAD_LIMITS.message} znaków.`),
});

export type Lead = z.output<typeof leadSchema>;

/**
 * The submitted fields as strings. Each is clipped well past its limit: the
 * value goes back to the browser on an error, and a script posting
 * megabytes must not get them echoed.
 */
export function leadValuesFromForm(form: FormData): LeadValues {
  const out = {} as LeadValues;
  for (const field of LEAD_FIELDS) {
    const raw = form.get(field);
    const limit = field === "budget" ? 40 : LEAD_LIMITS[field];
    out[field] = typeof raw === "string" ? raw.slice(0, limit + 500) : "";
  }
  return out;
}

/** The trap field was filled in. */
export function isBotSubmit(form: FormData): boolean {
  const v = form.get(HONEYPOT_FIELD);
  return typeof v === "string" && v.trim() !== "";
}

export type LeadParse = { ok: true; lead: Lead } | { ok: false; errors: Partial<Record<LeadField, string>> };

/** The first problem per field, in Polish. */
export function parseLead(values: LeadValues): LeadParse {
  const parsed = leadSchema.safeParse(values);
  if (parsed.success) return { ok: true, lead: parsed.data };
  const errors: Partial<Record<LeadField, string>> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as LeadField;
    if (!errors[field]) errors[field] = issue.message;
  }
  return { ok: false, errors };
}

// ---- throttle -----------------------------------------------------------------

export interface Throttle {
  /** Counts a hit for `key`; true = over the limit (refused, not counted). */
  hit(key: string, now?: number): boolean;
}

/**
 * At most `max` hits per key in any `windowMs`. In memory, so per server
 * instance: it stops a script hammering one instance, nothing more. The
 * map is capped (least recently seen keys go first) so a sweep over many
 * addresses can't grow it without end.
 */
export function createThrottle(max: number, windowMs: number, maxKeys = 5_000): Throttle {
  const hits = new Map<string, number[]>();
  return {
    hit(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      hits.delete(key);
      if (recent.length >= max) {
        hits.set(key, recent);
        return true;
      }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > maxKeys) {
        const oldest = hits.keys().next().value;
        if (oldest !== undefined) hits.delete(oldest);
      }
      return false;
    },
  };
}

// ---- who sent it --------------------------------------------------------------

/** The visitor's address as the platform reports it (first x-forwarded-for hop). */
export function clientIp(forwardedFor: string | null, realIp: string | null): string {
  const first = (forwardedFor ?? "").split(",")[0]?.trim();
  return first || realIp?.trim() || "unknown";
}

/**
 * sha256 of the address - the raw IP is never stored. With a server-side
 * salt: a bare sha256 of an IPv4 address is undone by hashing all four
 * billion of them, which takes minutes.
 */
export function hashIp(ip: string, salt: string): string {
  return createHash("sha256").update(`kaleido-lead:${salt}:${ip}`).digest("hex");
}

/** The landing_leads row (migration 0047). */
export function leadRow(lead: Lead, meta: { ipHash: string; userAgent: string | null }) {
  return {
    name: lead.name,
    email: lead.email,
    company: lead.company,
    website: lead.website,
    ad_budget: lead.budget,
    message: lead.message,
    ip_hash: meta.ipHash,
    user_agent: meta.userAgent ? meta.userAgent.slice(0, 400) : null,
  };
}

// ---- the e-mail to the agency -------------------------------------------------

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One line, no control characters (a subject is a mail header). */
const oneLine = (s: string) =>
  s
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function budgetLabel(value: BudgetValue | null): string | null {
  return BUDGET_OPTIONS.find((o) => o.value === value)?.label ?? null;
}

/**
 * Subject, HTML and plain text for the agency's inbox. `receivedAt` comes
 * formatted (Europe/Warsaw) from the caller. Every visitor value is escaped;
 * the address is the only link, and zod has already checked it.
 */
export function buildLeadEmail(lead: Lead, receivedAt: string) {
  const who = lead.company ?? lead.name ?? lead.email;
  const subject = oneLine(`Kaleido: prośba o rozmowę - ${who}`).slice(0, 150);
  const rows: Array<[string, string | null]> = [
    ["Imię", lead.name],
    ["E-mail", lead.email],
    ["Firma lub sklep", lead.company],
    ["Adres strony", lead.website],
    ["Budżet reklamowy / mies.", budgetLabel(lead.budget)],
    ["Wiadomość", lead.message],
  ];

  const text = [
    "Nowa prośba o rozmowę z kaleidodata.com",
    "",
    ...rows.map(([label, value]) => `${label}: ${value ?? "-"}`),
    "",
    `Wysłano: ${receivedAt}`,
  ].join("\n");

  const cell = (label: string, value: string | null) => {
    const shown =
      value === null
        ? '<span style="color:#9a9ba0">-</span>'
        : label === "E-mail"
          ? `<a href="mailto:${esc(value)}" style="color:#3f7a28">${esc(value)}</a>`
          : esc(value);
    return `<tr>
      <td style="padding:8px 12px 8px 0;color:#6b6c70;font-size:13px;vertical-align:top;white-space:nowrap">${esc(label)}</td>
      <td style="padding:8px 0;color:#1d1e21;font-size:14px;line-height:1.5;white-space:pre-wrap">${shown}</td>
    </tr>`;
  };

  const html = `
  <div style="background:#f5f3ee;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <table role="presentation" width="100%" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;border-collapse:separate">
      <tr><td style="padding:22px 24px 6px;font-size:18px;font-weight:700;color:#1d1e21">Nowa prośba o rozmowę</td></tr>
      <tr><td style="padding:0 24px 12px;font-size:13px;color:#6b6c70">z kaleidodata.com · ${esc(receivedAt)}</td></tr>
      <tr><td style="padding:0 24px 22px">
        <table role="presentation" style="border-collapse:collapse">${rows.map(([l, v]) => cell(l, v)).join("")}</table>
      </td></tr>
    </table>
  </div>`;

  return { subject, html, text };
}

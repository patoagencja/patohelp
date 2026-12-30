// "Kaleido stracił dostęp do Waszego konta": when an agency identity stops
// reading a client's selected account (the client removed our business as a
// partner, the service account's Viewer role or the MCC link), the client's
// people get a plain e-mail with the steps to add it back, and the agency a
// short FYI. Detection, scheduling, recipients and the e-mail text live here.
// Import-free (unit tests run it under Node type stripping).

import type { ConnectionProvider } from "./ids";

/** Who has to act: the client (access removed) or the agency (Meta: shared, not assigned). */
export type LossCause = "client" | "agency";

export interface LossEntry {
  name: string | null;
  /** First time the asset was seen missing (ISO). */
  since: string;
  cause: LossCause;
}

/** Missing assets of one provider, by asset key. */
export type ProviderLosses = Record<string, LossEntry>;

/** What a client's report_cache "sync:access-loss" entry holds. */
export type LossState = Partial<Record<ConnectionProvider, ProviderLosses>>;

const key = (id: unknown) =>
  String(id ?? "")
    .trim()
    .toLowerCase()
    .replace(/^act_/, "")
    .replace(/-/g, "");

/**
 * Selected assets the identity's (complete) listing no longer contains.
 * `shared` (Meta: ad accounts still shared with our business) turns a loss
 * into the agency's job; null = unknown, the client is asked.
 */
export function missingSelected(
  selected: Array<{ id: string; name: string | null }>,
  visible: ReadonlySet<string>,
  shared: ReadonlySet<string> | null
): Array<{ key: string; id: string; name: string | null; cause: LossCause }> {
  const out: Array<{ key: string; id: string; name: string | null; cause: LossCause }> = [];
  const seen = new Set<string>();
  for (const s of selected) {
    const k = key(s.id);
    if (!k || seen.has(k) || visible.has(k)) continue;
    seen.add(k);
    out.push({ key: k, id: s.id, name: s.name, cause: shared?.has(k) ? "agency" : "client" });
  }
  return out;
}

/** Losses after one check: still-missing keep their first-seen time, found-again ones drop. */
export function updateLosses(
  prev: ProviderLosses | undefined,
  missing: Array<{ key: string; name: string | null; cause: LossCause }>,
  nowIso: string
): ProviderLosses {
  const next: ProviderLosses = {};
  for (const m of missing) {
    const before = prev?.[m.key];
    next[m.key] = { name: m.name ?? before?.name ?? null, since: before?.since ?? nowIso, cause: m.cause };
  }
  return next;
}

export function sameLosses(a: ProviderLosses | undefined, b: ProviderLosses | undefined): boolean {
  const ak = Object.keys(a ?? {}).sort();
  const bk = Object.keys(b ?? {}).sort();
  if (ak.join("|") !== bk.join("|")) return false;
  return ak.every((k) => {
    const x = a![k];
    const y = b![k];
    return x.since === y.since && x.cause === y.cause && x.name === y.name;
  });
}

/**
 * A listing can miss an account for a moment (a platform hiccup, an access
 * being re-granted as we look): only a loss seen across checks at least
 * this far apart is real enough to e-mail anyone about.
 */
export const LOSS_CONFIRM_MS = 60 * 60_000;

export function confirmedLosses(
  losses: ProviderLosses | undefined,
  nowMs: number,
  confirmMs = LOSS_CONFIRM_MS
): Array<LossEntry & { key: string }> {
  return Object.entries(losses ?? {})
    .filter(([, e]) => {
      const t = Date.parse(e.since);
      return Number.isFinite(t) && t <= nowMs - confirmMs;
    })
    .map(([k, e]) => ({ key: k, ...e }));
}

/** At most one reminder per integration this often. */
export const REMIND_EVERY_DAYS = 3;

/** `lastSentOn` / `today`: Warsaw yyyy-MM-dd. */
export function reminderDue(lastSentOn: string | null, today: string, everyDays = REMIND_EVERY_DAYS): boolean {
  if (!lastSentOn) return true;
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastSentOn}T00:00:00Z`)) / 86_400_000);
  return !Number.isFinite(days) || days >= everyDays;
}

/** A plain e-mail, not an alarm: only inside the client's notification hours (default 8-20). */
export function withinSendingHours(hour: number, start = 8, end = 20): boolean {
  if (!(start < end)) return true;
  return hour >= start && hour < end;
}

// ---------------------------------------------------------------- recipients

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  return EMAIL.test(e) && e.length <= 254 ? e : null;
}

/** On one of the domains, or a subdomain of one (link.patoagencja.com is patoagencja.com's). */
export function onDomain(email: string, domains: readonly string[]): boolean {
  const at = email.lastIndexOf("@");
  if (at < 1) return false;
  const domain = email.slice(at + 1).toLowerCase();
  return domains.some((d) => {
    const dd = d.trim().toLowerCase().replace(/^@/, "");
    return !!dd && (domain === dd || domain.endsWith(`.${dd}`));
  });
}

/**
 * The client's people: their notification lists (alerts / digest) plus
 * their own panel users. Never a password-link account (a made-up address on
 * the share domain) and never an agency mailbox - the agency gets its own
 * FYI instead of a client's to-do.
 */
export function clientRecipients(input: {
  lists: ReadonlyArray<ReadonlyArray<unknown>>;
  users: ReadonlyArray<{ email: unknown; role: unknown }>;
  agencyDomains: readonly string[];
  shareDomain: string;
  max?: number;
}): string[] {
  const out: string[] = [];
  const consider = (raw: unknown) => {
    const e = normalizeEmail(raw);
    if (!e || out.includes(e)) return;
    if (onDomain(e, [input.shareDomain])) return;
    if (onDomain(e, input.agencyDomains)) return;
    out.push(e);
  };
  for (const list of input.lists) for (const raw of list) consider(raw);
  for (const u of input.users) if (u.role === "client") consider(u.email);
  return out.slice(0, input.max ?? 20);
}

/**
 * Who at the agency gets the FYI: AGENCY_NOTIFY_EMAIL when set, otherwise the
 * agency mailboxes already on this client's notification lists.
 */
export function agencyRecipients(input: {
  configured: ReadonlyArray<unknown>;
  lists: ReadonlyArray<ReadonlyArray<unknown>>;
  agencyDomains: readonly string[];
  max?: number;
}): string[] {
  const out: string[] = [];
  const add = (raw: unknown) => {
    const e = normalizeEmail(raw);
    if (e && !out.includes(e)) out.push(e);
  };
  input.configured.forEach(add);
  if (!out.length) {
    for (const list of input.lists) {
      for (const raw of list) {
        const e = normalizeEmail(raw);
        if (e && onDomain(e, input.agencyDomains)) add(e);
      }
    }
  }
  return out.slice(0, input.max ?? 10);
}

// ---------------------------------------------------------------- e-mails

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "„DRE Drzwi” (act_111)", or just the id when no name is known. */
export function assetPhrase(a: { name: string | null; id: string }): string {
  return a.name ? `„${a.name}” (${a.id})` : a.id;
}

function render(opts: {
  title: string;
  paragraphs: string[];
  steps?: string[];
  link?: { href: string; label: string } | null;
  footer: string;
}): { text: string; html: string } {
  const text = [
    opts.title,
    "",
    ...opts.paragraphs.flatMap((p) => [p, ""]),
    ...(opts.steps?.length ? [...opts.steps.map((s, i) => `${i + 1}. ${s}`), ""] : []),
    ...(opts.link ? [`${opts.link.label}: ${opts.link.href}`, ""] : []),
    opts.footer,
  ].join("\n");

  const p = (s: string) => `<p style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.55">${esc(s)}</p>`;
  const steps = opts.steps?.length
    ? `<ol style="margin:0 0 14px;padding-left:20px;color:#334155;font-size:14px;line-height:1.6">${opts.steps
        .map((s) => `<li style="margin:0 0 4px">${esc(s)}</li>`)
        .join("")}</ol>`
    : "";
  const link = opts.link
    ? `<p style="margin:4px 0 14px"><a href="${esc(opts.link.href)}" style="display:inline-block;padding:10px 16px;border-radius:999px;background:#0f172a;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">${esc(opts.link.label)}</a></p>`
    : "";
  const html = `
  <div style="background:#f1f5f9;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;border-collapse:separate">
      <tr><td style="padding:22px 24px 8px">
        <div style="font-size:17px;font-weight:700;color:#0f172a;margin:0 0 12px">${esc(opts.title)}</div>
        ${opts.paragraphs.map(p).join("")}
        ${steps}
        ${link}
      </td></tr>
      <tr><td style="padding:12px 24px 18px;color:#94a3b8;font-size:12px;border-top:1px solid #f1f5f9">${esc(opts.footer)}</td></tr>
    </table>
  </div>`;
  return { text, html };
}

/** To the client's people: what was lost and how to add it back. */
export function accessLostEmail(input: {
  clientName: string;
  providerLabel: string;
  assets: Array<{ name: string | null; id: string }>;
  /** "dodajcie ponownie adres X jako Czytelnika" (grant.ts regrantPhrase). */
  regrant: string;
  steps: string[];
  panelUrl: string | null;
}): EmailContent {
  const many = input.assets.length > 1;
  const list = input.assets.map(assetPhrase).join(", ");
  const title = `Kaleido stracił dostęp do ${many ? "Waszych kont" : "Waszego konta"} ${input.providerLabel}`;
  const { text, html } = render({
    title,
    paragraphs: [
      `Kaleido stracił dostęp do ${many ? "Waszych kont" : "Waszego konta"} ${list} – ${input.regrant}. Bez tego dane z ${input.providerLabel} w panelu ${input.clientName} przestały się uzupełniać.`,
      "Instrukcja (ok. 2 minuty):",
    ],
    steps: input.steps,
    link: input.panelUrl ? { href: input.panelUrl, label: "Zobacz połączenia w panelu" } : null,
    footer: "Gdy dostęp wróci, brakujące dni uzupełnią się same w ciągu ok. 30 minut. Wysłane automatycznie przez Kaleido.",
  });
  return { subject: `${title} – ${input.clientName}`, text, html };
}

/** "1 adres", "3 adresy", "5 adresów". */
export function plAddresses(n: number): string {
  const tens = n % 100;
  const ones = n % 10;
  const word = n === 1 ? "adres" : ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? "adresy" : "adresów";
  return `${n} ${word}`;
}

/** To the agency: an FYI, not a task. */
export function agencyFyiEmail(input: {
  clientName: string;
  providerLabel: string;
  assets: Array<{ name: string | null; id: string }>;
  recipients: number;
}): EmailContent {
  const list = input.assets.map(assetPhrase).join(", ");
  const title = `FYI: ${input.clientName} – Kaleido stracił dostęp do ${input.providerLabel}`;
  const sent =
    input.recipients > 0
      ? `Wysłaliśmy klientowi instrukcję, jak dodać dostęp ponownie (${plAddresses(input.recipients)}). Nic nie trzeba robić – jeśli dostęp nie wróci, przypomnimy klientowi za 3 dni.`
      : "Klient nie ma adresów do powiadomień ani kont w panelu, więc nikt po jego stronie nie dostał instrukcji – daj mu znać.";
  const { text, html } = render({
    title,
    paragraphs: [`Klient ${input.clientName} odebrał nam dostęp do: ${list}. Dane z ${input.providerLabel} przestały się pobierać.`, sent],
    footer: "Wysłane automatycznie przez Kaleido.",
  });
  return { subject: title, text, html };
}

/**
 * To the agency when a client user added accounts themselves. Our
 * identities read every client's accounts, so the attach rules can prove
 * only that the client knew the id and that no other client syncs it; this
 * puts every client-made addition in front of a person.
 */
export function clientAttachedEmail(input: {
  clientName: string;
  providerLabel: string;
  assets: Array<{ name: string | null; id: string }>;
  panelUrl: string | null;
}): EmailContent {
  const list = input.assets.map(assetPhrase).join(", ");
  const title = `FYI: ${input.clientName} sam podłączył ${input.providerLabel}`;
  const { text, html } = render({
    title,
    paragraphs: [
      `Osoba z ${input.clientName} dodała w Połączeniach: ${list}. Dane pobierzemy przez dostęp agencji.`,
      "Jeśli to nie jest konto tego klienta, usuń je w Ustawieniach klienta (Integracje).",
    ],
    link: input.panelUrl ? { href: input.panelUrl, label: "Zobacz połączenia klienta" } : null,
    footer: "Wysłane automatycznie przez Kaleido.",
  });
  return { subject: title, text, html };
}

/** To the agency, Meta only: the account is still shared with us, the system user just lacks the assignment. */
export function agencyAssignEmail(input: {
  clientName: string;
  assets: Array<{ name: string | null; id: string }>;
  steps: string[];
}): EmailContent {
  const list = input.assets.map(assetPhrase).join(", ");
  const title = `Do przypisania: ${input.clientName} – konto Meta bez przypisania do użytkownika systemowego`;
  const { text, html } = render({
    title,
    paragraphs: [
      `${input.assets.length > 1 ? "Konta" : "Konto"} ${list} klienta ${input.clientName} ${input.assets.length > 1 ? "są" : "jest"} nadal udostępnione naszej firmie, ale użytkownik systemowy nie ma do nich przypisania, więc dane się nie pobierają. Klient nie musi nic robić.`,
      "Przypisz:",
    ],
    steps: input.steps,
    footer: "Wysłane automatycznie przez Kaleido.",
  });
  return { subject: title, text, html };
}

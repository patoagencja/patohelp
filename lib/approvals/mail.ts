import type { SupabaseClient } from "@supabase/supabase-js";
import { formatInTimeZone } from "date-fns-tz";
import { pl } from "date-fns/locale";

import { AGENCY_DOMAINS } from "@/lib/agency/domains";
import { clientMail, type ClientMailKind, type ClientMailSection } from "@/lib/approvals/client-mail";
import { APPROVALS_BUCKET, parseStoragePath } from "@/lib/approvals/rules";
import {
  REMIND_MAX_AGE_DAYS,
  batchMailKey,
  chunk,
  orphanedObjects,
  reminderKey,
  remindersDue,
  versionMailKey,
  versionMailsDue,
  type ScheduleRow,
} from "@/lib/approvals/schedule";
import { allowedLoginDomains, SHARE_EMAIL_DOMAIN } from "@/lib/auth/login-policy";
import { brandEmailTone } from "@/lib/branding/palette";
import { clientRecipients, withinSendingHours } from "@/lib/connections/reminders";
import { toBranding } from "@/lib/dashboard/branding";
import { describeError } from "@/lib/integrations/errors";
import { KALEIDO_FOOTER, brandHeaderRows, emailBrand } from "@/lib/notify/email-brand";
import { sendEmail } from "@/lib/notify/send";
import { isMissingTableError } from "@/lib/shop/parse";

// The client's e-mails about "Do akceptacji" and the Storage clean-up:
//   - announceBatch: right after the agency sends a zestaw (Server Action),
//   - runApprovalsPass: from the notify-alerts cron (every 30 minutes) -
//     the e-mail about corrected versions (grouped per client), the one
//     reminder for a zestaw still waiting after 3 days, and at night the
//     removal of files whose upload never got its row.
// Every e-mail is best effort: skipped silently without mail config
// (RESEND_API_KEY + NOTIFY_FROM_EMAIL) or recipients, deduplicated through
// notifications_sent (each key once, ever), never throws.

const WARSAW_TZ = "Europe/Warsaw";
/** One address at a time (the client's people don't see each other's addresses), this many at most. */
const MAX_RECIPIENTS = 10;
/** Resend's default limit is 2 requests a second. */
const SEND_GAP_MS = 550;
/** The night window (Warsaw) in which the cron also tidies the bucket. */
const CLEANUP_HOURS: readonly [number, number] = [2, 5];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function mailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY && !!process.env.NOTIFY_FROM_EMAIL;
}

function panelLink(slug: string): string | null {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || null;
  return appUrl ? `${appUrl}/${encodeURIComponent(slug)}/akceptacja` : null;
}

function agencyDomains(): string[] {
  const login = allowedLoginDomains();
  return [...new Set([...AGENCY_DOMAINS, ...(login === "*" ? [] : login)])];
}

interface ClientInfo {
  id: string;
  slug: string;
  name: string;
  brandRows: string;
  button: { bg: string; fg: string } | null;
}

/** Name, slug and the e-mail branding (logo strip, button colour) of one client. */
async function clientInfo(admin: SupabaseClient, clientId: string): Promise<ClientInfo | null> {
  // select("*"): absent branding columns on an older schema just mean no branding.
  const { data } = await admin.from("clients").select("*").eq("id", clientId).maybeSingle();
  if (!data) return null;
  const name = String(data.name ?? "Klient");
  const branding = toBranding(data);
  const brand = emailBrand(branding.logoUrl, brandEmailTone(branding.brandColor));
  return {
    id: clientId,
    slug: String(data.slug ?? ""),
    name,
    brandRows: brandHeaderRows(brand, name, 28),
    button: brand.accent && brand.onAccent ? { bg: brand.accent, fg: brand.onAccent } : null,
  };
}

/**
 * The client's people for these e-mails: the alert and digest lists (when
 * switched on) plus the client's own panel users - never an agency mailbox
 * or a password-link account (lib/connections/reminders.ts).
 */
async function recipientsFor(admin: SupabaseClient, clientId: string): Promise<{ to: string[]; hours: [number, number] }> {
  const [settings, digest, users] = await Promise.all([
    admin.from("notification_settings").select("email_enabled, emails, hour_start, hour_end").eq("client_id", clientId).maybeSingle(),
    admin.from("notification_settings").select("weekly_digest_enabled, weekly_digest_emails").eq("client_id", clientId).maybeSingle(),
    admin.from("users").select("email, role").eq("client_id", clientId),
  ]);
  const s = settings.data as { email_enabled?: boolean; emails?: unknown; hour_start?: number; hour_end?: number } | null;
  const d = (digest.error ? null : digest.data) as { weekly_digest_enabled?: boolean; weekly_digest_emails?: unknown } | null;
  const to = clientRecipients({
    lists: [s?.email_enabled ? listOf(s.emails) : [], d?.weekly_digest_enabled ? listOf(d.weekly_digest_emails) : []],
    users: (users.data ?? []) as Array<{ email: unknown; role: unknown }>,
    agencyDomains: agencyDomains(),
    shareDomain: SHARE_EMAIL_DOMAIN,
    max: MAX_RECIPIENTS,
  });
  return { to, hours: [s?.hour_start ?? 8, s?.hour_end ?? 20] };
}

/**
 * Claim keys once, ever: false when any of them was claimed before (on any
 * day) or the read fails - nothing is sent rather than risk a repeat.
 */
async function claimOnce(admin: SupabaseClient, clientId: string, keys: string[], today: string): Promise<boolean> {
  if (!keys.length) return false;
  const { data, error } = await admin
    .from("notifications_sent")
    .select("alert_key")
    .eq("client_id", clientId)
    .in("alert_key", keys)
    .limit(1);
  if (error || (data ?? []).length) return false;
  const { error: insertError } = await admin
    .from("notifications_sent")
    .insert(keys.map((alert_key) => ({ client_id: clientId, alert_key, sent_on: today })));
  return !insertError;
}

async function releaseClaim(admin: SupabaseClient, clientId: string, keys: string[], today: string): Promise<void> {
  await admin.from("notifications_sent").delete().eq("client_id", clientId).eq("sent_on", today).in("alert_key", keys);
}

async function deliver(
  to: string[],
  mail: { subject: string; html: string; text: string },
  /** Epoch ms after which no further address is tried (the cron's hard stop). */
  stopAt = Number.POSITIVE_INFINITY
): Promise<{ reached: number; errors: string[] }> {
  let reached = 0;
  const errors: string[] = [];
  for (const [i, address] of to.entries()) {
    if (i > 0) await sleep(SEND_GAP_MS);
    if (i > 0 && Date.now() > stopAt) {
      errors.push(`stopped at the run's time limit before ${to.length - i} of ${to.length} addresses`);
      break;
    }
    const res = await sendEmail([address], mail.subject, mail.html, mail.text);
    if (res.ok) reached += 1;
    else errors.push(res.error ?? "send failed");
  }
  return { reached, errors };
}

/** "wysłany 27 gru". */
const sentLabel = (iso: string) => `wysłany ${formatInTimeZone(iso, WARSAW_TZ, "d MMM", { locale: pl })}`;

function buildMail(kind: ClientMailKind, client: ClientInfo, sections: ClientMailSection[]) {
  return clientMail({
    kind,
    clientName: client.name,
    sections,
    link: panelLink(client.slug),
    brandRows: client.brandRows,
    button: client.button,
    footer: KALEIDO_FOOTER,
  });
}

export type AnnounceResult = { sent: number; skipped?: "no-mail" | "no-recipients" | "already" | "empty" | "failed" };

/**
 * "Masz 3 nowe projekty do akceptacji": once per zestaw, right after the
 * agency sent it. A file added to the zestaw later (a retry) doesn't send a
 * second e-mail. Never throws.
 */
export async function announceBatch(
  admin: SupabaseClient,
  input: { clientId: string; batchId: string; now?: Date }
): Promise<AnnounceResult> {
  if (!mailConfigured()) return { sent: 0, skipped: "no-mail" };
  const today = formatInTimeZone(input.now ?? new Date(), WARSAW_TZ, "yyyy-MM-dd");
  const key = batchMailKey(input.batchId);
  try {
    const { data: rows, error } = await admin
      .from("creative_approvals")
      .select("*")
      .eq("client_id", input.clientId)
      .eq("batch_id", input.batchId)
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    if (error || !rows?.length) return { sent: 0, skipped: "empty" };
    const [client, { to }] = await Promise.all([clientInfo(admin, input.clientId), recipientsFor(admin, input.clientId)]);
    if (!client || !to.length) return { sent: 0, skipped: "no-recipients" };
    if (!(await claimOnce(admin, input.clientId, [key], today))) return { sent: 0, skipped: "already" };

    const mail = buildMail("batch", client, [
      {
        name: (rows.find((r) => r.batch_name)?.batch_name as string | undefined) ?? null,
        meta: null,
        items: rows.map((r) => ({ title: String(r.title), version: Number(r.version) || 1 })),
      },
    ]);
    const { reached, errors } = await deliver(to, mail);
    if (!reached) {
      console.error("[approvals] batch mail failed", errors.join(" | "));
      await releaseClaim(admin, input.clientId, [key], today);
      return { sent: 0, skipped: "failed" };
    }
    return { sent: reached };
  } catch (err) {
    console.error("[approvals] batch mail failed", describeError(err));
    return { sent: 0, skipped: "failed" };
  }
}

// ------------------------------------------------------------- cron pass

export interface ApprovalsPassResult {
  reminders: number;
  versionMails: number;
  orphansRemoved: number;
  skipped: string[];
  errors: string[];
}

type Row = {
  id: string;
  client_id: string;
  batch_id: string;
  batch_name: string | null;
  title: string;
  status: string;
  created_at: string;
  parent_id?: string | null;
  version?: number | null;
};

const toSchedule = (r: Row): ScheduleRow => ({
  id: r.id,
  clientId: r.client_id,
  batchId: r.batch_id,
  batchName: r.batch_name,
  title: r.title,
  status: r.status,
  createdAt: r.created_at,
  parentId: r.parent_id ?? null,
  version: Number(r.version) || 1,
});

/**
 * The cron's part: corrected-version e-mails, 3-day reminders and (2:00-4:59
 * Warsaw) the orphan clean-up. No new e-mail or clean-up step starts after
 * `deadlineMs`, and an e-mail under way goes to no further address after
 * `stopMs` (one that reached nobody then is released for the next run, so
 * a response cut off mid-send never keeps a claim nobody got); never throws.
 */
export async function runApprovalsPass(
  admin: SupabaseClient,
  opts: { now?: Date; deadlineMs: number; stopMs?: number }
): Promise<ApprovalsPassResult> {
  const result: ApprovalsPassResult = { reminders: 0, versionMails: 0, orphansRemoved: 0, skipped: [], errors: [] };
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const today = formatInTimeZone(now, WARSAW_TZ, "yyyy-MM-dd");
  const hour = Number(formatInTimeZone(now, WARSAW_TZ, "H"));
  const open = () => Date.now() < opts.deadlineMs;

  const stopAt = opts.stopMs ?? Number.POSITIVE_INFINITY;
  try {
    if (mailConfigured()) await mailPass(admin, { nowMs, today, hour, open, stopAt, result });
    else result.skipped.push("mail not configured");
  } catch (err) {
    result.errors.push(`mail: ${describeError(err)}`);
  }

  if (hour >= CLEANUP_HOURS[0] && hour < CLEANUP_HOURS[1]) {
    try {
      result.orphansRemoved = await cleanupOrphanedUploads(admin, { nowMs, open, errors: result.errors });
    } catch (err) {
      result.errors.push(`cleanup: ${describeError(err)}`);
    }
  }
  return result;
}

async function mailPass(
  admin: SupabaseClient,
  ctx: { nowMs: number; today: string; hour: number; open: () => boolean; stopAt: number; result: ApprovalsPassResult }
): Promise<void> {
  const { nowMs, today, hour, open, stopAt, result } = ctx;
  // Everything still pending from the last two weeks (the reminder's
  // window); select("*") so it works before migration 0053 too.
  const since = new Date(nowMs - (REMIND_MAX_AGE_DAYS + 1) * 86_400_000).toISOString();
  const { data, error } = await admin
    .from("creative_approvals")
    .select("*")
    .eq("status", "pending")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(2000);
  if (error) {
    if (!isMissingTableError(error)) result.errors.push(`read: ${error.message}`);
    return;
  }
  const rows = ((data ?? []) as Row[]).map(toSchedule);
  if (!rows.length) return;

  // Which of the candidates were already told (each key once, ever).
  const reminderCandidates = remindersDue(rows, nowMs);
  const versionCandidates = versionMailsDue(rows, nowMs);
  const keys = [
    ...reminderCandidates.map((r) => reminderKey(r.batchId)),
    ...[...versionCandidates.values()].flat().map((r) => versionMailKey(r.id)),
  ];
  if (!keys.length) return;
  const claimed = new Set<string>();
  for (const part of chunk(keys, 100)) {
    const { data: sent, error: sentError } = await admin.from("notifications_sent").select("alert_key").in("alert_key", part);
    if (sentError) {
      result.errors.push(`claims: ${sentError.message}`);
      return;
    }
    for (const s of sent ?? []) claimed.add(String(s.alert_key));
  }
  const reminders = remindersDue(
    rows,
    nowMs,
    new Set(reminderCandidates.filter((r) => claimed.has(reminderKey(r.batchId))).map((r) => r.batchId))
  );
  const versions = versionMailsDue(rows, nowMs, new Set(rows.filter((r) => claimed.has(versionMailKey(r.id))).map((r) => r.id)));

  // What the client asked for on each corrected version's previous one.
  const parentIds = [...versions.values()].flat().map((r) => r.parentId).filter((v): v is string => !!v);
  const requests = new Map<string, string>();
  for (const part of chunk(parentIds, 100)) {
    const { data: parents } = await admin.from("creative_approvals").select("id, status, comment").in("id", part);
    for (const p of parents ?? []) {
      if (p.status === "changes_requested" && typeof p.comment === "string" && p.comment.trim()) {
        requests.set(String(p.id), p.comment);
      }
    }
  }

  const clientIds = [...new Set([...reminders.map((r) => r.clientId), ...versions.keys()])];
  for (const clientId of clientIds) {
    if (!open()) {
      result.skipped.push("deadline reached - remaining approval e-mails next run");
      break;
    }
    try {
      const [client, { to, hours }] = await Promise.all([clientInfo(admin, clientId), recipientsFor(admin, clientId)]);
      if (!client || !to.length) continue;
      // A plain e-mail, not an alarm: only in the client's notification hours.
      if (!withinSendingHours(hour, hours[0], hours[1])) continue;

      const revised = versions.get(clientId) ?? [];
      if (revised.length) {
        const ids = revised.map((r) => versionMailKey(r.id));
        if (await claimOnce(admin, clientId, ids, today)) {
          const sections = groupSections(revised, (r) => ({
            title: r.title,
            version: r.version ?? 1,
            request: r.parentId ? requests.get(r.parentId) ?? null : null,
          }));
          const { reached, errors } = await deliver(to, buildMail("revised", client, sections), stopAt);
          if (reached) result.versionMails += 1;
          else {
            result.errors.push(`${clientId}/versions: ${errors.join(" | ")}`);
            await releaseClaim(admin, clientId, ids, today);
          }
        }
      }

      const due = reminders.filter((r) => r.clientId === clientId);
      if (due.length && open()) {
        const ids = due.map((r) => reminderKey(r.batchId));
        if (await claimOnce(admin, clientId, ids, today)) {
          const sections: ClientMailSection[] = due.map((r) => ({
            name: r.batchName,
            meta: sentLabel(r.since),
            items: r.items.map((i) => ({ title: i.title, version: i.version ?? 1 })),
          }));
          const { reached, errors } = await deliver(to, buildMail("reminder", client, sections), stopAt);
          if (reached) result.reminders += 1;
          else {
            result.errors.push(`${clientId}/reminder: ${errors.join(" | ")}`);
            await releaseClaim(admin, clientId, ids, today);
          }
        }
      }
    } catch (err) {
      result.errors.push(`${clientId}: ${describeError(err)}`);
    }
  }
}

/** Rows grouped into one section per zestaw, in the order they come. */
function groupSections(rows: ScheduleRow[], item: (r: ScheduleRow) => ClientMailSection["items"][number]): ClientMailSection[] {
  const map = new Map<string, ClientMailSection>();
  for (const r of rows) {
    const s = map.get(r.batchId) ?? { name: r.batchName, meta: null, items: [] };
    if (!s.name && r.batchName) s.name = r.batchName;
    s.items.push(item(r));
    map.set(r.batchId, s);
  }
  return [...map.values()];
}

// ------------------------------------------------------------- clean-up

type Listed = { name: string; id: string | null; created_at?: string | null };

/** Every entry under a prefix (Storage lists at most 1000 per call). */
async function listAll(admin: SupabaseClient, prefix: string): Promise<Listed[] | null> {
  const out: Listed[] = [];
  for (let offset = 0; offset < 20_000; offset += 1000) {
    const { data, error } = await admin.storage
      .from(APPROVALS_BUCKET)
      .list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) return null;
    out.push(...((data ?? []) as Listed[]));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Delete files older than 24 h that have no row: an upload whose finalize
 * never ran (tab closed mid-zestaw, a lost connection). Folder by folder in
 * random order, so a night cut short by the time budget is picked up by the
 * next one; a folder whose rows can't be read is left alone. Returns how
 * many files were removed.
 */
export async function cleanupOrphanedUploads(
  admin: SupabaseClient,
  ctx: { nowMs: number; open: () => boolean; errors: string[] }
): Promise<number> {
  // Without the table every file would look orphaned: never delete then.
  const probe = await admin.from("creative_approvals").select("id").limit(1);
  if (probe.error) return 0;

  const root = await listAll(admin, "");
  if (!root) {
    ctx.errors.push("cleanup: bucket listing failed");
    return 0;
  }
  let removed = 0;
  const isOurs = (p: string) => parseStoragePath(p) !== null;
  for (const client of shuffled(root.filter((e) => e.id === null && UUID.test(e.name)))) {
    if (!ctx.open()) break;
    const batches = await listAll(admin, client.name);
    if (!batches) continue;
    for (const batch of shuffled(batches.filter((e) => e.id === null && UUID.test(e.name)))) {
      if (!ctx.open()) break;
      const prefix = `${client.name}/${batch.name}`;
      const files = await listAll(admin, prefix);
      if (!files?.length) continue;
      const objects = files
        .filter((f) => f.id !== null)
        .map((f) => ({ path: `${prefix}/${f.name}`, createdAt: f.created_at ?? null }));
      const known = new Set<string>();
      let readable = true;
      for (const part of chunk(objects.map((o) => o.path), 100)) {
        const { data, error } = await admin.from("creative_approvals").select("storage_path").in("storage_path", part);
        if (error) {
          readable = false;
          break;
        }
        for (const r of data ?? []) known.add(String(r.storage_path));
      }
      if (!readable) continue;
      const doomed = orphanedObjects(objects, known, ctx.nowMs, isOurs);
      for (const part of chunk(doomed, 100)) {
        const { error } = await admin.storage.from(APPROVALS_BUCKET).remove(part);
        if (error) ctx.errors.push(`cleanup: ${error.message}`);
        else removed += part.length;
      }
    }
  }
  return removed;
}

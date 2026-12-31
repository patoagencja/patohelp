// The timed side of "Do akceptacji" (the notify-alerts cron runs it every
// 30 minutes): which zestawy get a reminder, which corrected versions get
// their e-mail, and which Storage objects are leftovers of an upload that
// never finished. Pure and import-free (unit tests run it under Node's type
// stripping); the cron pass in lib/approvals/mail.ts does the reading,
// claiming and sending.

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** A zestaw still waiting this long gets one reminder... */
export const REMIND_AFTER_DAYS = 3;
/** ...unless it waits longer than this: by then the agency has followed up itself. */
export const REMIND_MAX_AGE_DAYS = 14;
/**
 * Corrected versions are told in one e-mail per client, not one per file:
 * the agency usually fixes several at once, so the cron waits this long
 * after the newest...
 */
export const VERSION_MAIL_QUIET_MINUTES = 15;
/** ...and gives up on versions older than this (the reminder takes over). */
export const VERSION_MAIL_MAX_AGE_HOURS = 48;
/** An object this old without a row is an upload whose finalize never ran. */
export const ORPHAN_MIN_AGE_HOURS = 24;

/** notifications_sent keys: each is claimed once, ever. */
export const batchMailKey = (batchId: string) => `approvals-batch-${batchId}`;
export const reminderKey = (batchId: string) => `approvals-reminder-${batchId}`;
export const versionMailKey = (id: string) => `approvals-version-${id}`;

export interface ScheduleRow {
  id: string;
  clientId: string;
  batchId: string;
  batchName: string | null;
  title: string;
  status: string;
  createdAt: string;
  /** Null for a first version (and before migration 0053). */
  parentId?: string | null;
  version?: number;
}

export interface DueReminder {
  clientId: string;
  batchId: string;
  batchName: string | null;
  /** When the zestaw's oldest still-pending design was sent. */
  since: string;
  /** Its pending designs, in sending order. */
  items: ScheduleRow[];
}

const ms = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : NaN;
};

/**
 * Zestawy whose oldest pending design was sent 3-14 days ago, oldest first.
 * Every pending design of the zestaw is listed (a corrected version that
 * joined it later included); `claimed` holds the zestawy already reminded.
 */
export function remindersDue(rows: readonly ScheduleRow[], nowMs: number, claimed: ReadonlySet<string> = new Set()): DueReminder[] {
  const groups = new Map<string, DueReminder>();
  for (const r of rows) {
    if (r.status !== "pending") continue;
    const key = `${r.clientId}/${r.batchId}`;
    const g = groups.get(key);
    if (g) {
      g.items.push(r);
      if (r.createdAt < g.since) g.since = r.createdAt;
      if (!g.batchName && r.batchName) g.batchName = r.batchName;
    } else {
      groups.set(key, { clientId: r.clientId, batchId: r.batchId, batchName: r.batchName, since: r.createdAt, items: [r] });
    }
  }
  const out: DueReminder[] = [];
  for (const g of groups.values()) {
    if (claimed.has(g.batchId)) continue;
    const age = nowMs - ms(g.since);
    if (!(age >= REMIND_AFTER_DAYS * DAY) || age > REMIND_MAX_AGE_DAYS * DAY) continue;
    g.items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    out.push(g);
  }
  return out.sort((a, b) => a.since.localeCompare(b.since));
}

/**
 * Pending corrected versions to announce, grouped per client. A client's
 * group waits until its newest version is 15 minutes old (more may be on
 * the way); versions older than 48 hours are left to the reminder.
 */
export function versionMailsDue(
  rows: readonly ScheduleRow[],
  nowMs: number,
  claimed: ReadonlySet<string> = new Set()
): Map<string, ScheduleRow[]> {
  const byClient = new Map<string, ScheduleRow[]>();
  for (const r of rows) {
    if (r.status !== "pending" || !r.parentId || claimed.has(r.id)) continue;
    const age = nowMs - ms(r.createdAt);
    if (!(age >= 0) || age > VERSION_MAIL_MAX_AGE_HOURS * HOUR) continue;
    const list = byClient.get(r.clientId) ?? [];
    list.push(r);
    byClient.set(r.clientId, list);
  }
  for (const [clientId, list] of [...byClient]) {
    const newest = Math.max(...list.map((r) => ms(r.createdAt)));
    if (nowMs - newest < VERSION_MAIL_QUIET_MINUTES * 60_000) byClient.delete(clientId);
    else list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  return byClient;
}

export interface StoredObject {
  path: string;
  /** When Storage recorded it; null/invalid = unknown (never deleted). */
  createdAt: string | null;
}

/**
 * Objects to delete: in this feature's path shape (`isOurs`), older than
 * 24 hours and with no row. An object of unknown age is kept - deleting the
 * file of a design someone is looking at is far worse than a stray file.
 */
export function orphanedObjects(
  objects: readonly StoredObject[],
  knownPaths: ReadonlySet<string>,
  nowMs: number,
  isOurs: (path: string) => boolean
): string[] {
  const out: string[] = [];
  for (const o of objects) {
    if (knownPaths.has(o.path) || !isOurs(o.path) || !o.createdAt) continue;
    const age = nowMs - ms(o.createdAt);
    if (age >= ORPHAN_MIN_AGE_HOURS * HOUR) out.push(o.path);
  }
  return out;
}

/** Cut a list into pieces of `size` (Storage and PostgREST take bounded lists). */
export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += Math.max(1, size)) out.push(list.slice(i, i + Math.max(1, size)));
  return out;
}

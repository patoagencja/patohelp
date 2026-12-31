import type { SupabaseClient } from "@supabase/supabase-js";
import { formatInTimeZone } from "date-fns-tz";

import { AGENCY_DOMAINS } from "@/lib/agency/domains";
import { allowedLoginDomains, SHARE_EMAIL_DOMAIN } from "@/lib/auth/login-policy";
import { ga4PropertyNames, selectedAdAccounts } from "@/lib/connections/attach";
import { metaAssignSteps, grantSteps, regrantPhrase } from "@/lib/connections/grant";
import { assetKey, CONNECTION_LABEL, CONNECTION_PROVIDERS, displayAssetId, type ConnectionProvider } from "@/lib/connections/ids";
import {
  agencyBusinessId,
  agencyMccId,
  grantValues,
  loadGoogleIdentity,
  loadMetaIdentity,
} from "@/lib/connections/identities";
import {
  accessLostEmail,
  agencyAssignEmail,
  agencyFyiEmail,
  agencyRecipients,
  clientRecipients,
  confirmedLosses,
  missingSelected,
  reminderDue,
  sameLosses,
  updateLosses,
  withinSendingHours,
  type LossState,
} from "@/lib/connections/reminders";
import { readLossStates, writeLossState } from "@/lib/connections/state";
import { decrypt } from "@/lib/integrations/encryption";
import { describeError } from "@/lib/integrations/errors";
import { getServiceAccountEmail, listAccessiblePropertiesPaged } from "@/lib/integrations/ga4";
import { selectedGa4Properties } from "@/lib/integrations/ga4-merge";
import { adsServiceAccountCredentials, listAgencyCustomers } from "@/lib/integrations/google-ads";
import { listAllAdAccounts, listBusinessAdAccounts } from "@/lib/integrations/meta-ads";
import { sendEmail } from "@/lib/notify/send";

// The lost-access pass of the notify-alerts cron. Once per run each agency
// identity lists what it reads (one listing per identity, shared by every
// client), every client connected through it is compared with that list,
// and an account missing from two checks an hour apart gets the client's
// people a plain e-mail ("dodajcie ponownie ...") and the agency an FYI -
// at most once per integration per 3 days, and nothing once it is back.
// Uses report_cache and notifications_sent only: no new migration.

const WARSAW_TZ = "Europe/Warsaw";
/** One identity listing may take this long before the pass gives up on it. */
const LISTING_TIMEOUT_MS = 25_000;
/** Client reminders go out one address at a time; this many at most. */
const MAX_CLIENT_RECIPIENTS = 10;
/** Resend's default limit is 2 requests a second. */
const SEND_GAP_MS = 550;

export interface ReminderRunResult {
  checked: number;
  lost: number;
  reminded: number;
  agencyNotices: number;
  skipped: string[];
  errors: string[];
}

interface Row {
  clientId: string;
  provider: ConnectionProvider;
  selected: Array<{ id: string; name: string | null }>;
  /** Which identity listing applies: "meta", "google" (agency token), "google_sa" (Ads service account), "ga4". */
  group: string;
}

interface Listing {
  visible: Set<string>;
  /** Meta: keys still shared with our business; null = unknown. */
  shared: Set<string> | null;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`listing timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readCreds(encrypted: unknown): Record<string, unknown> | null {
  if (typeof encrypted !== "string" || !encrypted) return null;
  try {
    return JSON.parse(decrypt(encrypted)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Agency mailboxes: the auto-provisioned agency domains plus the login allow-list. */
export function agencyDomains(): string[] {
  const login = allowedLoginDomains();
  return [...new Set([...AGENCY_DOMAINS, ...(login === "*" ? [] : login)])];
}

const listOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Who at the agency gets a client's FYIs (AGENCY_NOTIFY_EMAIL, else agency addresses on its lists). */
export async function agencyRecipientsFor(admin: SupabaseClient, clientId: string): Promise<string[]> {
  const [settings, digest] = await Promise.all([
    admin.from("notification_settings").select("email_enabled, emails").eq("client_id", clientId).maybeSingle(),
    admin
      .from("notification_settings")
      .select("weekly_digest_enabled, weekly_digest_emails")
      .eq("client_id", clientId)
      .maybeSingle(),
  ]);
  const s = settings.data as { email_enabled?: boolean; emails?: unknown } | null;
  const d = (digest.error ? null : digest.data) as { weekly_digest_enabled?: boolean; weekly_digest_emails?: unknown } | null;
  return agencyRecipients({
    configured: (process.env.AGENCY_NOTIFY_EMAIL ?? "").split(","),
    lists: [s?.email_enabled ? listOf(s.emails) : [], d?.weekly_digest_enabled ? listOf(d.weekly_digest_emails) : []],
    agencyDomains: agencyDomains(),
  });
}

export async function runAccessReminders(
  admin: SupabaseClient,
  opts: { now?: Date; deadlineMs: number }
): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { checked: 0, lost: 0, reminded: 0, agencyNotices: 0, skipped: [], errors: [] };
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const today = formatInTimeZone(now, WARSAW_TZ, "yyyy-MM-dd");
  const hour = Number(formatInTimeZone(now, WARSAW_TZ, "H"));
  const open = () => Date.now() < opts.deadlineMs;

  // 1. Integrations connected through an agency identity.
  const { data: integrations, error } = await admin
    .from("integrations")
    .select("client_id, provider, account_ids, credentials_encrypted")
    .in("provider", [...CONNECTION_PROVIDERS]);
  if (error) {
    result.errors.push(`integrations: ${error.message}`);
    return result;
  }

  // Only connections through THE agency identities: "add our business /
  // address back" is the wrong advice for any other token (a system user
  // from a client's own Business Manager, a person's Google login).
  const [meta, google] = await Promise.all([
    agencyBusinessId() ? loadMetaIdentity(admin).catch(() => null) : Promise.resolve(null),
    agencyMccId() ? loadGoogleIdentity(admin).catch(() => null) : Promise.resolve(null),
  ]);
  const adsSaCreds = agencyMccId() ? adsServiceAccountCredentials() : null;
  const rows: Row[] = [];
  for (const r of integrations ?? []) {
    const provider = r.provider as ConnectionProvider;
    const creds = readCreds(r.credentials_encrypted);
    if (!creds) continue;
    let group: string | null = null;
    if (provider === "meta_ads" && meta && creds.access_token === meta.access_token) {
      group = "meta";
    } else if (provider === "google_ads" && creds.mode === "service_account" && adsSaCreds) {
      group = "google_sa";
    } else if (provider === "google_ads" && google && creds.refresh_token === google.refresh_token) {
      group = "google";
    } else if (provider === "ga4" && creds.mode === "service_account") {
      group = "ga4";
    }
    if (!group) continue;
    const selected =
      provider === "ga4"
        ? (() => {
            const names = ga4PropertyNames(r.account_ids);
            return selectedGa4Properties(r.account_ids).map((id) => ({ id, name: names.get(id) ?? null }));
          })()
        : selectedAdAccounts(r.account_ids);
    if (selected.length) rows.push({ clientId: String(r.client_id), provider, selected, group });
  }
  if (!rows.length) return result;

  // 2. One complete listing per identity; an incomplete or failed one
  // proves nothing, so its clients keep their state untouched.
  const listings = new Map<string, Listing>();
  const groups = [...new Set(rows.map((r) => r.group))];
  const business = agencyBusinessId();
  await Promise.all(
    groups.map(async (g) => {
      try {
        if (g === "meta" && meta && business) {
          const token = meta.access_token;
          const [listed, shared] = await Promise.all([
            withTimeout(listAllAdAccounts(token), LISTING_TIMEOUT_MS),
            withTimeout(listBusinessAdAccounts(token, business), LISTING_TIMEOUT_MS).catch(() => null),
          ]);
          if (!listed.complete) throw new Error("listing incomplete");
          listings.set(g, {
            visible: new Set(listed.accounts.map((a) => assetKey(a.id))),
            shared: shared?.complete ? new Set(shared.accounts.map((a) => assetKey(a.id))) : null,
          });
        } else if (g === "google_sa" && adsSaCreds) {
          const listed = await withTimeout(listAgencyCustomers(adsSaCreds, agencyMccId()), LISTING_TIMEOUT_MS);
          if (!listed.mccReachable) throw new Error("the service account does not reach the MCC");
          listings.set(g, { visible: new Set(listed.accounts.map((a) => assetKey(a.id))), shared: null });
        } else if (g === "google" && google) {
          const listed = await withTimeout(listAgencyCustomers(google.refresh_token, agencyMccId()), LISTING_TIMEOUT_MS);
          if (!listed.mccReachable) throw new Error("agency token does not reach the MCC");
          listings.set(g, { visible: new Set(listed.accounts.map((a) => assetKey(a.id))), shared: null });
        } else if (g === "ga4") {
          const email = getServiceAccountEmail();
          if (!email) throw new Error("no service account");
          const listed = await withTimeout(
            listAccessiblePropertiesPaged({ mode: "service_account", client_email: email }),
            LISTING_TIMEOUT_MS
          );
          if (!listed.complete) throw new Error("listing incomplete");
          listings.set(g, { visible: new Set(listed.properties.map((p) => assetKey(p.propertyId))), shared: null });
        }
      } catch (err) {
        result.skipped.push(`${g}: ${describeError(err)}`);
      }
    })
  );

  // 3. Update every checked client's loss state (kept across runs, so a
  // loss is confirmed only when it outlives one check).
  const clientIds = [...new Set(rows.map((r) => r.clientId))];
  const states = await readLossStates(admin, clientIds);
  if (!states) {
    result.errors.push("report_cache unreadable - pass skipped");
    return result;
  }
  const nextStates = new Map<string, LossState>();
  for (const row of rows) {
    const listing = listings.get(row.group);
    if (!listing) continue;
    result.checked += 1;
    const state = nextStates.get(row.clientId) ?? { ...(states.get(row.clientId) ?? {}) };
    const missing = missingSelected(row.selected, listing.visible, listing.shared);
    state[row.provider] = updateLosses(state[row.provider], missing, nowIso);
    nextStates.set(row.clientId, state);
  }
  for (const [clientId, state] of nextStates) {
    const before = states.get(clientId) ?? {};
    if (CONNECTION_PROVIDERS.some((p) => !sameLosses(before[p], state[p]))) {
      await writeLossState(admin, clientId, state);
    }
  }

  // 4. E-mails for confirmed losses, inside the clients' notification hours.
  const due: Array<{
    clientId: string;
    provider: ConnectionProvider;
    group: string;
    client: ReturnType<typeof confirmedLosses>;
    agency: ReturnType<typeof confirmedLosses>;
  }> = [];
  for (const [clientId, state] of nextStates) {
    for (const provider of CONNECTION_PROVIDERS) {
      const confirmed = confirmedLosses(state[provider], now.getTime());
      if (!confirmed.length) continue;
      result.lost += confirmed.length;
      due.push({
        clientId,
        provider,
        group: rows.find((r) => r.clientId === clientId && r.provider === provider)?.group ?? "",
        client: confirmed.filter((l) => l.cause === "client"),
        agency: confirmed.filter((l) => l.cause === "agency"),
      });
    }
  }
  if (!due.length || !process.env.RESEND_API_KEY || !process.env.NOTIFY_FROM_EMAIL) return result;

  const dueIds = [...new Set(due.map((d) => d.clientId))];
  const [clientsRes, settingsRes, digestRes, usersRes] = await Promise.all([
    admin.from("clients").select("id, name, slug").in("id", dueIds),
    admin.from("notification_settings").select("client_id, email_enabled, emails, hour_start, hour_end").in("client_id", dueIds),
    // Columns of migration 0022: read apart so their absence costs only the digest list.
    admin.from("notification_settings").select("client_id, weekly_digest_enabled, weekly_digest_emails").in("client_id", dueIds),
    admin.from("users").select("email, role, client_id").eq("role", "client").in("client_id", dueIds),
  ]);
  const clients = new Map((clientsRes.data ?? []).map((c) => [String(c.id), c]));
  const settings = new Map((settingsRes.data ?? []).map((s) => [String(s.client_id), s]));
  const digests = new Map((digestRes.error ? [] : digestRes.data ?? []).map((s) => [String(s.client_id), s]));
  const domains = agencyDomains();
  const configuredAgency = (process.env.AGENCY_NOTIFY_EMAIL ?? "").split(",");
  const grant = grantValues();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? null;

  for (const d of due) {
    if (!open()) {
      result.skipped.push("deadline reached - remaining reminders next run");
      break;
    }
    const client = clients.get(d.clientId);
    if (!client) continue;
    const s = settings.get(d.clientId);
    if (!withinSendingHours(hour, s?.hour_start ?? 8, s?.hour_end ?? 20)) continue;
    const digest = digests.get(d.clientId);
    const lists = [
      s?.email_enabled ? listOf(s.emails) : [],
      digest?.weekly_digest_enabled ? listOf(digest.weekly_digest_emails) : [],
    ];
    const agencyTo = agencyRecipients({ configured: configuredAgency, lists, agencyDomains: domains });
    const label = CONNECTION_LABEL[d.provider];
    const named = (l: { key: string; name: string | null }) => {
      const id = d.provider === "meta_ads" ? `act_${l.key}` : l.key;
      return { name: l.name, id: displayAssetId(d.provider, id) };
    };

    try {
      if (d.client.length) {
        const to = clientRecipients({
          lists,
          users: (usersRes.data ?? []).filter((u) => String(u.client_id) === d.clientId),
          agencyDomains: domains,
          shareDomain: SHARE_EMAIL_DOMAIN,
          max: MAX_CLIENT_RECIPIENTS,
        });
        // Nobody to tell on either side: not even a claim (the page and the
        // banner still show the loss).
        if ((to.length || agencyTo.length) && (await claim(admin, d.clientId, `access-lost-${d.provider}`, today))) {
          const assets = d.client.map(named);
          const mail = accessLostEmail({
            clientName: String(client.name),
            providerLabel: label,
            assets,
            regrant: regrantPhrase(d.provider, grant[d.provider]),
            steps: grantSteps(d.provider, grant[d.provider]),
            panelUrl: appUrl ? `${appUrl}/${encodeURIComponent(String(client.slug))}/polaczenia` : null,
          });
          // One address at a time: a client's people don't see each other's addresses.
          let reached = 0;
          for (const address of to) {
            const sent = await sendEmail([address], mail.subject, mail.html, mail.text);
            if (sent.ok) reached += 1;
            else result.errors.push(`${d.clientId}/${d.provider}: ${sent.error ?? "send failed"}`);
            await sleep(SEND_GAP_MS);
          }
          let fyiSent = false;
          if (agencyTo.length) {
            const fyi = agencyFyiEmail({ clientName: String(client.name), providerLabel: label, assets, recipients: reached });
            fyiSent = (await sendEmail(agencyTo, fyi.subject, fyi.html, fyi.text)).ok;
          }
          if (reached === 0 && !fyiSent) {
            // Nobody heard: release the claim so the next run tries again.
            await release(admin, d.clientId, `access-lost-${d.provider}`, today);
          } else {
            if (reached > 0) result.reminded += 1;
            if (fyiSent) result.agencyNotices += 1;
          }
        }
      }
      if (d.agency.length && agencyTo.length && (await claim(admin, d.clientId, `access-unassigned-${d.provider}`, today))) {
        const assets = d.agency.map(named);
        const systemUser = d.group === "meta" ? meta?.identity?.name ?? null : null;
        const mail = agencyAssignEmail({
          clientName: String(client.name),
          assets,
          steps: metaAssignSteps(systemUser, assets.length === 1 ? assets[0].name : null),
        });
        const sent = await sendEmail(agencyTo, mail.subject, mail.html, mail.text);
        if (sent.ok) result.agencyNotices += 1;
        else await release(admin, d.clientId, `access-unassigned-${d.provider}`, today);
      }
    } catch (err) {
      result.errors.push(`${d.clientId}/${d.provider}: ${describeError(err)}`);
    }
  }
  return result;
}

/**
 * Claim today's reminder for this key: false when one went out within the
 * last 3 days (or was already claimed today). A failed read counts as
 * "can't tell" - nothing is sent rather than risk a daily e-mail.
 */
async function claim(admin: SupabaseClient, clientId: string, key: string, today: string): Promise<boolean> {
  const { data, error } = await admin
    .from("notifications_sent")
    .select("sent_on")
    .eq("client_id", clientId)
    .eq("alert_key", key)
    .order("sent_on", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return false;
  if (!reminderDue((data?.sent_on as string | null) ?? null, today)) return false;
  const { error: insertError } = await admin
    .from("notifications_sent")
    .insert({ client_id: clientId, alert_key: key, sent_on: today });
  return !insertError;
}

async function release(admin: SupabaseClient, clientId: string, key: string, today: string): Promise<void> {
  await admin.from("notifications_sent").delete().eq("client_id", clientId).eq("alert_key", key).eq("sent_on", today);
}

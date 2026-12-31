import { formatInTimeZone } from "date-fns-tz";
import { NextResponse } from "next/server";

import { runApprovalsPass, type ApprovalsPassResult } from "@/lib/approvals/mail";
import { runAccessReminders, type ReminderRunResult } from "@/lib/connections/remind";
import { isCronAuthorized } from "@/lib/integrations/cron-auth";
import { readAlertAdsWindow } from "@/lib/alerts/ads-window";
import { alertDetail, detectAnomalies, type Anomaly } from "@/lib/alerts/anomalies";
import { burnoutAnnouncedPrefix } from "@/lib/alerts/burnout";
import { costAnnouncedPrefix } from "@/lib/alerts/cost-spikes";
import { isSiteDownSymptom } from "@/lib/alerts/data-flow";
import { getSiteDownAlerts } from "@/lib/alerts/site-guard-read";
import { streakAnnouncedPrefix } from "@/lib/alerts/streaks";
import { detectBudgetSpikes, type BudgetConfig } from "@/lib/alerts/budget";
import { detectCreativeAlerts } from "@/lib/alerts/creative-tests";
import { getPacing, type FlightMetric } from "@/lib/alerts/pacing";
import { distinctAdsetName } from "@/lib/dashboard/goal-names";
import { describeError } from "@/lib/integrations/errors";
import {
  getExpiringTokens,
  getUnhealthyIntegrations,
} from "@/lib/dashboard/integration-health";
import { isMetaSessionInvalidated } from "@/lib/integrations/errors";
import {
  buildDigest,
  sendEmail,
  sendTelegram,
  sendWhatsApp,
  type AlertItem,
} from "@/lib/notify/send";
import { brandEmailTone } from "@/lib/branding/palette";
import { toBranding } from "@/lib/dashboard/branding";
import { emailBrand } from "@/lib/notify/email-brand";
import { rotateForTick } from "@/lib/notify/run-order";
import { createAdminClient } from "@/lib/supabase/admin";

// Vercel Cron: detect anomalies + pacing shortfalls and notify each client's
// configured recipients (email / WhatsApp), respecting their allowed hours and
// deduplicating so each alert is sent at most once per day (a streak alert
// once per streak). Alongside: the lost-access reminders (an agency identity
// stopped reading a client's account - lib/connections/remind.ts) and the
// "Do akceptacji" pass (corrected-version e-mails, the 3-day reminder per
// zestaw and, at night, removing uploads that never got their row -
// lib/approvals/mail.ts).
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const WARSAW_TZ = "Europe/Warsaw";
/** No reminder e-mail starts after this; the response waits for the pass until REMINDERS_WAIT_MS. */
const REMINDERS_DEADLINE_MS = 80_000;
const REMINDERS_WAIT_MS = 105_000;
/**
 * No approvals e-mail goes to one more address after this: a send in flight
 * when the response returns at REMINDERS_WAIT_MS would be cut off with its
 * claim kept (each key once, ever). A mail that reached nobody is released.
 */
const REMINDERS_STOP_MS = 100_000;
/**
 * No client's alerts start after this. A started client claims its items
 * right before its send, so a run killed at maxDuration (120 s) mid-send
 * would lose them for the day; the clients left out go first on a later
 * tick (the order rotates each tick, lib/notify/run-order).
 */
const ALERTS_START_DEADLINE_MS = 85_000;

interface Settings {
  client_id: string;
  email_enabled: boolean;
  emails: string[];
  whatsapp_enabled: boolean;
  whatsapp_numbers: string[];
  telegram_enabled: boolean;
  telegram_chat_ids: string[];
  hour_start: number;
  hour_end: number;
  min_severity: string;
  daily_spend_cap_minor_units: number | null;
  account_daily_spend_cap_minor_units: number | null;
  spike_multiplier: number | null;
}

/**
 * The alert_key prefix every e-mail about the same multi-day run shares:
 * a streak of one metric, one ad set's burned-out creative, one campaign's
 * cost spike of one metric (null: not a run id).
 */
const runAnnouncedPrefix = (alertId: string): string | null =>
  streakAnnouncedPrefix(alertId) ?? burnoutAnnouncedPrefix(alertId) ?? costAnnouncedPrefix(alertId);

const plusDaysIso = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const GOAL_UNIT: Record<FlightMetric, string> = {
  clicks: "kliknięć w link",
  clicks_all: "kliknięć",
  impressions: "wyświetleń",
  spend: "zł",
  conversions: "konwersji",
};

/** "1 240 kliknięć w link", "5 300 zł" (spend is stored in grosze). */
function goalValue(metric: FlightMetric, value: number): string {
  const n = metric === "spend" ? Math.round(value / 100) : Math.round(value);
  return `${n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ${GOAL_UNIT[metric]}`;
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const now = new Date();
  const today = formatInTimeZone(now, WARSAW_TZ, "yyyy-MM-dd");
  const hour = Number(formatInTimeZone(now, WARSAW_TZ, "H"));
  const startedAt = Date.now();

  // Runs side by side with the alerts below, with its own deadline for
  // starting new e-mails; never fails the alerts run.
  const remindersRun: Promise<ReminderRunResult | { error: string }> = runAccessReminders(admin, {
    now,
    deadlineMs: startedAt + REMINDERS_DEADLINE_MS,
  }).catch((err) => ({ error: describeError(err) }));
  const approvalsRun: Promise<ApprovalsPassResult | { error: string }> = runApprovalsPass(admin, {
    now,
    deadlineMs: startedAt + REMINDERS_DEADLINE_MS,
    stopMs: startedAt + REMINDERS_STOP_MS,
  }).catch((err) => ({ error: describeError(err) }));

  const { data: settingsRows } = await admin
    .from("notification_settings")
    .select(
      "client_id, email_enabled, emails, whatsapp_enabled, whatsapp_numbers, telegram_enabled, telegram_chat_ids, hour_start, hour_end, min_severity, daily_spend_cap_minor_units, account_daily_spend_cap_minor_units, spike_multiplier"
    );

  let notified = 0;
  let sendFailures = 0;
  let deferred = 0;
  const errors: string[] = [];

  for (const s of rotateForTick((settingsRows ?? []) as Settings[], startedAt)) {
    if (!s.email_enabled && !s.whatsapp_enabled && !s.telegram_enabled) continue;
    if (Date.now() - startedAt > ALERTS_START_DEADLINE_MS) {
      deferred += 1;
      continue;
    }
    // One client's failure (a detector throwing on odd data, a send error)
    // used to abort the whole run with a 500 - nobody after it was notified.
    try {
      // Critical budget spikes ignore quiet hours; everything else waits for the
      // allowed window. We still evaluate budget spikes every run so an overspend
      // is caught the moment fresh data lands, day or night.
      const inWindow = hour >= s.hour_start && hour < s.hour_end;

      // select("*"): the name plus the client's logo and colour for the
      // e-mail (absent columns on an older schema just mean no branding).
      const { data: client } = await admin
        .from("clients")
        .select("*")
        .eq("id", s.client_id)
        .single();
      const clientName = (client?.name as string) ?? "Klient";
      const branding = toBranding(client);

      const budgetConfig: BudgetConfig = {
        campaignCap: s.daily_spend_cap_minor_units ?? null,
        accountCap: s.account_daily_spend_cap_minor_units ?? null,
        multiplier: s.spike_multiplier && s.spike_multiplier > 0 ? s.spike_multiplier : 3,
      };

      // One read of the five weeks both detectors look at (as the panel's
      // scan does); a failed one makes each read its own window, as before.
      const shared = readAlertAdsWindow(admin, s.client_id);
      shared.catch(() => {});
      const [spikes, scanned, pacing, creativeAlerts, siteDown] = await Promise.all([
        detectBudgetSpikes(s.client_id, admin, budgetConfig, shared),
        detectAnomalies(s.client_id, admin, shared),
        getPacing(s.client_id),
        // Creative tests (seasonal / e-commerce clients only - the detector
        // checks); warnings only, so not even read in quiet hours. Best
        // effort: a failure here must not cost the client every other alert.
        inWindow
          ? detectCreativeAlerts(s.client_id, admin).catch((err): Anomaly[] => {
              console.warn(
                `[cron/notify-alerts] creative tests for ${s.client_id} failed`,
                describeError(err)
              );
              return [];
            })
          : Promise.resolve([] as Anomaly[]),
        // The website guard e-mails an outage itself (app/api/cron/site-guard);
        // never throws.
        getSiteDownAlerts(s.client_id),
      ]);
      // While the site is down, "Analytics sees nobody" and "the shop stopped
      // sending sales" are that outage: one Pilne e-mail, not three.
      const anomalies =
        siteDown.length > 0 ? scanned.filter((a) => !isSiteDownSymptom(a.id)) : scanned;

      const items: AlertItem[] = [];

      // A dead integration is urgent and self-hiding: the dashboard keeps looking
      // "LIVE" off the other providers while one source silently stops (SUNEW's
      // GA4 went unnoticed for 19 days). Critical, so it ignores quiet hours, and
      // deduped to once per day per provider by the notifications_sent key below.
      for (const h of await getUnhealthyIntegrations(s.client_id)) {
        const downFor =
          h.hoursSinceSuccess === null
            ? "nigdy się nie zsynchronizowało"
            : h.hoursSinceSuccess >= 24
              ? `brak danych od ${Math.floor(h.hoursSinceSuccess / 24)} dni`
              : `brak danych od ${Math.max(1, Math.round(h.hoursSinceSuccess))} godz.`;
        items.push({
          key: `integration-down-${h.provider}`,
          title: `${h.label} nie dostarcza danych`,
          detail: h.tokenExpired
            ? h.provider === "meta_ads"
              ? isMetaSessionInvalidated(h.lastError)
                ? `${downFor}. Facebook unieważnił sesję (zmiana hasła lub reset bezpieczeństwa) - wklej w Ustawieniach token System User, który nie zależy od hasła, albo połącz ponownie (naprawi wszystkich klientów z tym logowaniem).`
                : `${downFor}. Token wygasł - połącz ponownie albo wklej w Ustawieniach token System User, który nie wygasa.`
              : h.testingModeSuspected
                ? `${downFor}. Aplikacja Google jest w trybie Testing - tokeny wygasają po 7 dniach. Napraw: Google Cloud Console → APIs & Services → OAuth consent screen → Publish app, potem połącz ponownie.`
                : `${downFor}. Token wygasł - połącz ponownie w Ustawieniach.`
            : `${downFor}.${h.lastError ? ` Błąd: ${h.lastError}` : ""}`,
          scope: "Integracje",
          critical: true,
        });
      }

      // Heads-up before a token dies, so the data never has a gap. Not
      // critical - waits for the allowed window, once per day.
      if (inWindow) {
        for (const e of await getExpiringTokens(s.client_id)) {
          items.push({
            key: `token-expiring-${e.provider}`,
            title: `${e.label}: token wygaśnie za ${e.daysLeft} dni`,
            detail:
              "Wklej w Ustawieniach → Połączenia token System User, który nie wygasa.",
            scope: "Integracje",
          });
        }
      }

      // Single-day blowouts (critical) always fire, even outside the window.
      // Weekly elevated-spend (high) is a slower signal - respect the window.
      for (const a of spikes) {
        if (a.severity === "critical") {
          items.push({
            key: a.id,
            title: a.title,
            detail: a.description,
            scope: a.scopeLabel,
            critical: true,
          });
        } else if (inWindow) {
          items.push({
            key: a.id,
            title: a.title,
            detail: a.description,
            scope: a.scopeLabel,
          });
        }
      }

      // A streak goes out once, not every day it lasts. Its id keeps the
      // streak's first day; "already told" = an e-mail about a streak of the
      // same metric claimed after that day (an e-mail on day X is about days
      // before X, so one sent before the streak began was about an earlier
      // one). The claim is carried to today, so a streak longer than the
      // scanned week - whose first day then moves along with the scan - stays
      // the same streak. Another metric's e-mail doesn't count: the card
      // leads with the most important metric, and a Pilne halving of sales
      // must not hide behind an earlier Ważne note about ad purchases.
      // Burned-out creatives and cost spikes are runs too: one e-mail per
      // ad set / campaign run, not one a day while it lasts.
      const announcedStreaks = new Set<string>();
      for (const a of anomalies) {
        const prefix = a.streak ? runAnnouncedPrefix(a.id) : null;
        if (!a.streak || !prefix) continue;
        const { data: prior } = await admin
          .from("notifications_sent")
          .select("id")
          .eq("client_id", s.client_id)
          .like("alert_key", `${prefix}%`)
          .gt("sent_on", a.streak.start)
          .limit(1);
        if (!prior || prior.length === 0) continue;
        announcedStreaks.add(a.id);
        // A duplicate (already carried today) is fine; nothing else to do.
        await admin
          .from("notifications_sent")
          .insert({ client_id: s.client_id, alert_key: a.id, sent_on: today });
      }
      // A standing account problem (blocked account, rejected ads, budget
      // limit) keeps its id while it lasts: told once, by any e-mail about
      // it since it was first seen - not once a day for as long as it lasts.
      // Read-only checks, each its own: side by side.
      await Promise.all(
        anomalies.map(async (a) => {
          if (!a.ongoing || announcedStreaks.has(a.id)) return;
          const { data: prior } = await admin
            .from("notifications_sent")
            .select("id")
            .eq("client_id", s.client_id)
            .eq("alert_key", a.id)
            .gte("sent_on", a.ongoing.since)
            .lt("sent_on", today)
            .limit(1);
          if (prior && prior.length > 0) announcedStreaks.add(a.id);
        })
      );
      const sendable = anomalies.filter((a) => !announcedStreaks.has(a.id));

      // Critical anomalies (e.g. a shop taking zero orders on normal traffic)
      // cost money every hour they go unnoticed - they ignore quiet hours.
      for (const a of sendable) {
        if (a.severity !== "critical") continue;
        items.push({
          key: a.id,
          title: a.title,
          detail: alertDetail(a),
          note: a.agencyNote,
          scope: a.scopeLabel,
          critical: true,
        });
      }

      // Regular anomalies + pacing only inside the allowed hours.
      if (inWindow) {
        for (const a of sendable) {
          if (a.severity === "critical") continue; // already queued above
          if (s.min_severity === "high" && a.severity !== "high") continue;
          items.push({
            key: a.id,
            title: a.title,
            detail: alertDetail(a),
            note: a.agencyNote,
            scope: a.scopeLabel,
          });
        }
        // Losing / wearing-out ads: warnings, so they respect quiet hours.
        for (const a of creativeAlerts) {
          if (s.min_severity === "high" && a.severity !== "high") continue;
          items.push({
            key: a.id,
            title: a.title,
            detail: a.description,
            scope: a.scopeLabel,
          });
        }
        // Goal reached: once per goal ever (not once a day like the rest),
        // the moment it crosses 100% - the agency wants to know an ad set
        // has done its job so the budget can move. A goal that finished
        // reached more than 2 days ago is old news, not sent.
        for (const f of pacing) {
          if (f.target <= 0 || f.realized < f.target) continue;
          if (f.status === "upcoming") continue;
          if (f.status === "ended" && f.endDate < plusDaysIso(today, -2)) continue;
          const key = `goal-done-${f.id}`;
          const { data: already } = await admin
            .from("notifications_sent")
            .select("id")
            .eq("client_id", s.client_id)
            .eq("alert_key", key)
            .limit(1);
          if (already && already.length > 0) continue;
          const left = Math.max(f.daysLeft, 0);
          // A spend goal at 100% is a budget used up - a heads-up, not a win.
          if (f.metric === "spend") {
            items.push({
              key,
              title: `Budżet wykorzystany: ${f.adsetName ? distinctAdsetName(f.adsetName, f.campaignName) : f.campaignName}`,
              detail: `Wydano ${goalValue(f.metric, f.realized)} z ${goalValue(f.metric, f.target)} (${Math.round(
                f.realizedPct * 100
              )}%)${left > 0 ? `, ${left} ${left === 1 ? "dzień" : "dni"} przed końcem - sprawdź limity, żeby nie przekroczyć budżetu.` : "."}`,
              scope: f.adsetName ? `Zestaw w kampanii ${f.campaignName}` : "Budżet kampanii",
            });
            continue;
          }
          items.push({
            key,
            success: true,
            title: `Cel osiągnięty: ${f.adsetName ? distinctAdsetName(f.adsetName, f.campaignName) : f.campaignName}`,
            detail: `${goalValue(f.metric, f.realized)} z ${goalValue(f.metric, f.target)} (${Math.round(
              f.realizedPct * 100
            )}% celu)${
              f.status === "ended"
                ? "."
                : left > 0
                  ? `, ${left} ${left === 1 ? "dzień" : "dni"} przed końcem - można przesunąć budżet.`
                  : " - ostatni dzień."
            }`,
            scope: f.adsetName ? `Zestaw w kampanii ${f.campaignName}` : "Cel kampanii",
          });
        }
        for (const f of pacing) {
          if (f.status !== "behind") continue;
          // Reached goals are reported above, never as "nie dowozi".
          if (f.target > 0 && f.realized >= f.target) continue;
          items.push({
            key: `pacing-${f.id}`,
            title: `Nie dowozi: ${f.adsetName ? `${f.adsetName} (${f.campaignName})` : f.campaignName}`,
            detail: `Realizacja ${(f.realizedPct * 100).toFixed(0)}% celu, ${Math.max(
              f.daysLeft,
              0
            )} ${f.daysLeft === 1 ? "dzień" : "dni"} do końca.`,
            scope: "Pacing",
          });
        }
      }

      if (items.length === 0) continue;

      // Deduplicate: claim each item for today (unique constraint). Only a
      // duplicate means "already sent"; any other insert error must not
      // silently drop the alert, so it is sent unclaimed rather than lost.
      const fresh: AlertItem[] = [];
      const claimed: string[] = [];
      for (const item of items) {
        const { error } = await admin
          .from("notifications_sent")
          .insert({ client_id: s.client_id, alert_key: item.key, sent_on: today });
        if (!error) {
          fresh.push(item);
          claimed.push(item.key);
        } else if (error.code !== "23505") {
          console.warn(`[cron/notify-alerts] claim failed for ${s.client_id}/${item.key}`, error.message);
          fresh.push(item);
        }
      }

      if (fresh.length === 0) continue;

      const digest = buildDigest(
        clientName,
        fresh,
        emailBrand(branding.logoUrl, brandEmailTone(branding.brandColor))
      );
      const reached = fresh.filter((i) => i.success).length;
      const subject =
        reached === fresh.length
          ? reached === 1
            ? `Cel osiągnięty — ${clientName}: ${fresh[0].title.replace(/^Cel osiągnięty: /, "")}`
            : `Cele osiągnięte — ${clientName} (${reached})`
          : `Alerty — ${clientName} (${fresh.length})`;

      const results = await Promise.all([
        s.email_enabled ? sendEmail(s.emails ?? [], subject, digest.html) : null,
        s.whatsapp_enabled ? sendWhatsApp(s.whatsapp_numbers ?? [], digest.text) : null,
        s.telegram_enabled ? sendTelegram(s.telegram_chat_ids ?? [], digest.telegram) : null,
      ]);
      const tried = results.filter((r): r is NonNullable<typeof r> => r !== null);
      if (tried.length > 0 && tried.every((r) => !r.ok)) {
        // Nothing reached anyone: release the claims so the next run (30
        // min) tries again, instead of marking a dead integration or a
        // budget spike as delivered for the whole day.
        if (claimed.length) {
          await admin
            .from("notifications_sent")
            .delete()
            .eq("client_id", s.client_id)
            .eq("sent_on", today)
            .in("alert_key", claimed);
        }
        sendFailures += 1;
        errors.push(`${s.client_id}: ${tried.map((r) => r.error ?? "wysyłka nie powiodła się").join(" | ")}`);
        continue;
      }

      notified += 1;
    } catch (err) {
      const message = describeError(err);
      console.error(`[cron/notify-alerts] client ${s.client_id} failed`, message);
      errors.push(`${s.client_id}: ${message}`);
    }
  }

  const waitFor = <T>(run: Promise<T>) => {
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      run,
      new Promise<{ error: string }>((resolve) => {
        waitTimer = setTimeout(
          () => resolve({ error: "still running at the response deadline" }),
          Math.max(0, startedAt + REMINDERS_WAIT_MS - Date.now())
        );
      }),
    ]).finally(() => clearTimeout(waitTimer));
  };
  const [reminders, approvals] = await Promise.all([waitFor(remindersRun), waitFor(approvalsRun)]);

  return NextResponse.json({
    ok: true,
    clients_notified: notified,
    // Left for the next tick by the time budget (ALERTS_START_DEADLINE_MS).
    clients_deferred: deferred,
    send_failures: sendFailures,
    errors,
    access_reminders: reminders,
    approvals,
  });
}

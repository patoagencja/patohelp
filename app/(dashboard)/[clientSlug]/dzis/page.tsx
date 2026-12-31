import { Suspense } from "react";
import { redirect } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";

import { getNoticedSourcesForRequest } from "@/components/dashboard/integration-health-banner";
import { SectionBoundary } from "@/components/dashboard/section-boundary";
import {
  alertItems,
  bestItems,
  briefLink,
  briefNote,
  budgetAction,
  calendarActions,
  diagnosisRepeatsBrief,
  goalActions,
  testActions,
  todayActions,
} from "@/components/dashboard/today/today-items";
import {
  TodayActions,
  TodayAlerts,
  TodayBest,
  TodayBrief,
  TodayColumn,
  TodayNetLine,
  TodaySectionSkeleton,
} from "@/components/dashboard/today/today-view";
import { loadAbView } from "@/lib/ab/load";
import { getCurrentAlerts, getDropDiagnosis } from "@/lib/alerts/current";
import { customEventDefs } from "@/lib/calendar/custom";
import { loadCustomEvents } from "@/lib/calendar/custom-load";
import { EVENTS, upcoming } from "@/lib/calendar/events";
import { activeReminders } from "@/lib/calendar/reminders";
import { getActiveGoals } from "@/lib/dashboard/campaign-goals";
import { getClientBySlug, getViewer } from "@/lib/dashboard/context";
import { loadDashboardData } from "@/lib/dashboard/metrics";
import { loadNetProfitDays } from "@/lib/daily-net/load";
import { addDays, buildBrief, netProfitLine, pickBriefSource, type BriefKind } from "@/lib/today/brief";
import { loadSeasonBudgetToday, loadShopDays, loadYesterdayBest } from "@/lib/today/load";
import { countMarked, hiddenKeys, weekRecap, withoutMarked } from "@/lib/today/marks";
import { getTodayMarks } from "@/lib/today/marks-store";

export const dynamic = "force-dynamic";

const WARSAW_TZ = "Europe/Warsaw";

/**
 * "Dziś": the phone-first morning view - the brief (yesterday against the
 * usual same weekday, today so far), what needs a look, what we do today,
 * and yesterday's best. Shops get it in the nav; for everyone else the page
 * still works on a direct link, in clicks and visits, never in sales.
 *
 * Every read is one the other tabs already cache (the overview's default
 * 30-day data, the bell's alert scan, Testy kreacji's 7-day view, the goal
 * tiles, the season view), plus two small per-day reads of its own
 * (lib/today/load) and the "Zrobione / Pomiń" marks (lib/today/marks-store).
 * The calendar's reminders are computed in code (lib/calendar/reminders).
 * The brief waits for the 30-day data only; the sections stream in after
 * it, each behind its own boundary.
 */
export default async function TodayPage({ params }: { params: { clientSlug: string } }) {
  const client = await getClientBySlug(params.clientSlug);
  if (!client) redirect("/login");

  const base = `/${params.clientSlug}`;
  const isShop = client.clientType === "ecommerce";
  const now = new Date();
  const today = formatInTimeZone(now, WARSAW_TZ, "yyyy-MM-dd");
  const hour = Number(formatInTimeZone(now, WARSAW_TZ, "H"));

  // The overview's default range: its cached computation is shared, and its
  // 30 days hold yesterday and the four same weekdays before it.
  const [data, shopDays] = await Promise.all([
    loadDashboardData(client.id, "30d", null, null),
    // A failed read of the shop's own sales falls back to GA4.
    isShop ? loadShopDays(client.id, addDays(today, -29), today).catch(() => null) : Promise.resolve(null),
  ]);
  const picked = pickBriefSource({ isShop, trend: data.trend, shopDays, start: data.rangeStart, end: today });
  const brief = buildBrief({ picked, today, hour });
  const withVisits = picked?.days.some((d) => d.secondary !== null) ?? false;

  return (
    <div className="px-4 py-6 sm:px-6 md:py-8">
      <TodayColumn>
        {/* The top bar names the page; the heading stays for screen readers. */}
        <h1 className="sr-only">Dziś - {client.name}</h1>

        <TodayBrief
          brief={brief}
          note={briefNote(picked?.kind ?? null, picked?.source ?? null, withVisits)}
          link={briefLink(picked?.kind ?? null, base)}
          extra={
            // Net profit is computed from the shop's own sales feed: only when the brief speaks it.
            isShop && picked?.source === "shop" ? (
              <SectionBoundary name="today/net-profit">
                <Suspense fallback={null}>
                  <LiveNetLine clientId={client.id} base={base} yesterday={addDays(today, -1)} />
                </Suspense>
              </SectionBoundary>
            ) : null
          }
        />

        <SectionBoundary name="today/alerts">
          <Suspense fallback={<TodaySectionSkeleton title="Na co uważać" rows={1} />}>
            <LiveAlerts clientId={client.id} alertsHref={`${base}/alerty`} briefKind={picked?.kind ?? null} />
          </Suspense>
        </SectionBoundary>

        <SectionBoundary name="today/actions">
          <Suspense fallback={<TodaySectionSkeleton title="Co dziś robimy" />}>
            <LiveActions clientId={client.id} slug={params.clientSlug} base={base} isShop={isShop} today={today} />
          </Suspense>
        </SectionBoundary>

        <SectionBoundary name="today/best">
          <Suspense fallback={null}>
            <LiveBest clientId={client.id} base={base} isShop={isShop} yesterday={addDays(today, -1)} />
          </Suspense>
        </SectionBoundary>
      </TodayColumn>
    </div>
  );
}

/**
 * The same scan the header bell counts (request-cached, shared until the
 * next sync); "Dlaczego spadło?" comes out of that scan too.
 */
async function LiveAlerts({
  clientId,
  alertsHref,
  briefKind,
}: {
  clientId: string;
  alertsHref: string;
  briefKind: BriefKind | null;
}) {
  const [alerts, diagnosis, noticed] = await Promise.all([
    getCurrentAlerts(clientId),
    // Nice to have: a failed diagnosis leaves the alerts as they were.
    getDropDiagnosis(clientId).catch(() => null),
    // What the layout's health notice names (the same request-cached read).
    getNoticedSourcesForRequest(clientId),
  ]);
  const attention = alertItems(alerts, diagnosis, noticed);
  return (
    <TodayAlerts
      rows={attention.rows}
      hidden={attention.hidden}
      total={attention.total}
      alertsHref={alertsHref}
      diagnosis={diagnosis}
      restateDrop={!diagnosis || !diagnosisRepeatsBrief(briefKind, diagnosis)}
      seenAbove={attention.seenAbove}
    />
  );
}

async function LiveActions({
  clientId,
  slug,
  base,
  isShop,
  today,
}: {
  clientId: string;
  slug: string;
  base: string;
  isShop: boolean;
  today: string;
}) {
  const [goals, ab, budget, marks, viewer, custom] = await Promise.all([
    getActiveGoals(clientId),
    // Tests are judged on purchases: shops only (engagement clients never
    // see ROAS). "7d" = the Testy kreacji page's default, so its cache.
    isShop ? loadAbView(clientId, "7d", today).catch(() => null) : Promise.resolve(null),
    // A failed season read leaves the budget row out, not the section.
    loadSeasonBudgetToday(clientId, today).catch(() => null),
    // null = the store can't be read: no buttons, nothing hidden, no recap.
    getTodayMarks(clientId),
    getViewer(),
    // The client's own events (Kalendarz); never throws - without the
    // table, or on a failed read, the built-in occasions alone.
    loadCustomEvents(clientId, today),
  ]);
  // T-42 ... T-2 before an occasion, the client's own ones included.
  // Branches aren't saved per client yet, so none: a shop hears about every
  // occasion, an engagement client about the ones for everyone (and its own).
  const occasions = [...EVENTS, ...(custom.state === "ok" ? customEventDefs(custom.events) : [])];
  const reminders = activeReminders(upcoming(today, [], 60, occasions), today, { shop: isShop, branches: [] });
  const lists = {
    goal: goalActions(goals, base),
    test: ab ? testActions(ab, base) : [],
    calendar: calendarActions(reminders, base),
    budget: budgetAction(budget, base, today),
  };
  // Marked actions leave before the picking, so the next one takes the slot
  // (a skipped reminder takes its occasion's later reminders with it).
  const hidden = hiddenKeys(marks ?? [], lists.calendar);
  return (
    <TodayActions
      items={todayActions(withoutMarked(lists, hidden))}
      calmHref={base}
      withTests={isShop}
      marking={marks ? { client: slug } : null}
      handled={countMarked(lists, hidden)}
      recap={marks ? weekRecap(marks, today, viewer.userId) : null}
    />
  );
}

/**
 * "Zysk netto za wczoraj" (Wynik's model on one day). Nothing until the
 * shop's margins are set, and nothing when the shop hasn't sent yesterday
 * yet; a failed read just leaves the line out.
 */
async function LiveNetLine({ clientId, base, yesterday }: { clientId: string; base: string; yesterday: string }) {
  const days = await loadNetProfitDays(clientId, yesterday, yesterday).catch(() => null);
  const net = days?.byDate[yesterday]?.net ?? null;
  const parts = netProfitLine({ isShop: true, net });
  if (!parts || net === null) return null;
  return <TodayNetLine parts={parts} href={`${base}/wynik#zysk-netto`} loss={net < 0} />;
}

async function LiveBest({
  clientId,
  base,
  isShop,
  yesterday,
}: {
  clientId: string;
  base: string;
  isShop: boolean;
  yesterday: string;
}) {
  // Nice to have: a failed read just leaves the section out.
  const best = await loadYesterdayBest(clientId, yesterday, isShop).catch(() => null);
  return <TodayBest items={bestItems(best, base, isShop)} />;
}

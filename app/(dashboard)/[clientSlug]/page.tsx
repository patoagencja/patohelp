import { Suspense } from "react";
import { redirect } from "next/navigation";

import {
  AddActivityButton,
  AgencyActivity,
} from "@/components/dashboard/agency-activity";
import { ClientBrandMark } from "@/components/dashboard/client-brand-mark";
import { DailyScoreCard } from "@/components/dashboard/daily-score";
import { DateRangePicker } from "@/components/dashboard/date-range-picker";
import { DropDiagnosisCard } from "@/components/dashboard/drop-diagnosis";
import { getNoticedSourcesForRequest } from "@/components/dashboard/integration-health-banner";
import { LiveGoalTiles } from "@/components/dashboard/goal-tiles-live";
import { KpiCards } from "@/components/dashboard/kpi-cards";
import { MerSection } from "@/components/dashboard/mer-card";
import { OverviewDetails } from "@/components/dashboard/overview-details";
import { OverviewMetrics } from "@/components/dashboard/overview-metrics";
import { OverviewAiCard } from "@/components/dashboard/overview-ai-card";
import {
  aiSummaryForCard,
  AlertLine,
  attentionOf,
  GoodNews,
  OverviewSummary,
  StatusPill,
} from "@/components/dashboard/overview-summary";
import { buildPlanRows, PlanCard } from "@/components/dashboard/plan-card";
import { PresentStory } from "@/components/dashboard/present-story";
import { PrintHeader } from "@/components/dashboard/print-button";
import {
  preloadRecords,
  RecordsSection,
} from "@/components/dashboard/records-section";
import { SectionBoundary } from "@/components/dashboard/section-boundary";
import { SeasonOverviewCard } from "@/components/dashboard/season/season-overview-card";
import { SinceLastVisit } from "@/components/dashboard/since-last-visit";
import { TopCampaigns } from "@/components/dashboard/top-campaigns";
import type { Anomaly } from "@/lib/alerts/anomalies";
import { getCurrentAlerts, getDropDiagnosis } from "@/lib/alerts/current";
import { planOverview } from "@/lib/alerts/overview-story";
import { getPacing, type PacingFlight } from "@/lib/alerts/pacing";
import type { GlossaryKey } from "@/lib/dashboard/glossary";
import {
  loadDashboardData,
  normalizeRange,
  parseCustomRange,
  resolveDashboardRange,
} from "@/lib/dashboard/metrics";
import {
  getBudgetStatus,
  getEvents,
  getLatestSummary,
  getRecentAgencyWork,
} from "@/lib/dashboard/overview";
import { getClientBySlug, getViewer } from "@/lib/dashboard/context";
import { getDailyScore } from "@/lib/dashboard/score";
import { getEngagementGoals } from "@/lib/dashboard/goals";
import { getLogoLook } from "@/lib/branding/logo-look-fetch";
import { buildStory, overviewStatus, type Story } from "@/lib/dashboard/story";
import { loadEngagementYoY } from "@/lib/dashboard/yoy";
import { buildHero, heroKicker } from "@/lib/dashboard/hero";
import { buildQuickAnswers } from "@/lib/dashboard/quick-answers";
import type { PlanRow } from "@/components/dashboard/plan-card";
import type { AiSummary } from "@/lib/dashboard/overview";
import type { DropDiagnosis } from "@/lib/diagnose/drop";
import { getMonthPacing } from "@/lib/ecom/insights";
import { merWantsClaims, type PlatformClaims } from "@/lib/ecom/mer";
import { loadPlatformClaims, merInputFrom } from "@/lib/ecom/mer-data";

import { setMonthlyBudget } from "./actions";

export const dynamic = "force-dynamic";

export default async function OverviewPage({
  params,
  searchParams,
}: {
  params: { clientSlug: string };
  searchParams: { range?: string; from?: string; to?: string };
}) {
  // Every query below needs only the client row (one round trip); the
  // viewer's role (auth -> users, two trips) just decides what to render, so
  // it finishes alongside the data instead of gating it.
  const viewerPromise = getViewer();
  // Awaited below; this only stops Node flagging an early rejection.
  viewerPromise.catch(() => {});
  const client = await getClientBySlug(params.clientSlug);
  if (!client) {
    redirect("/login");
  }
  const clientType = client.clientType;

  const range = normalizeRange(searchParams.range);
  const custom = parseCustomRange(searchParams.from, searchParams.to);
  // The window getDashboardData will read - known up front, so events and
  // YoY needn't wait for the dashboard data to learn it.
  const period = resolveDashboardRange(range, custom);

  // Records stream in below the hero; start the (possibly cold) history scan
  // now rather than when React first reaches the section.
  preloadRecords(client.id, clientType === "ecommerce");

  // Campaign rings (gamification) are DRE-only for now.
  const isDre = params.clientSlug === "dre";

  const dataPromise = loadDashboardData(
    client.id,
    range,
    custom?.start ?? null,
    custom?.end ?? null
  );
  // Live anomaly digest (same engine as the Alerty tab): budget spikes first.
  // The very scan the header bell counts (getCurrentAlerts is request-cached
  // and shared across requests until the next sync). Its cards stream in
  // after the page, so it starts once the dashboard data is in instead of
  // racing it for the request's read slots; when the bell got there first,
  // the scan's reads still take the background lane (lib/supabase/fetch-all).
  const anomaliesPromise: Promise<Anomaly[]> = dataPromise.then(() =>
    getCurrentAlerts(client.id)
  );
  // Rejections surface where the promise is awaited (inside Suspense); this
  // only stops Node from flagging it as unhandled while it waits.
  anomaliesPromise.catch(() => {});
  // "Dlaczego spadło?" rides on the same scan (request-cached): no extra
  // reads unless the key result dropped. A failure just leaves the card out.
  const diagnosisPromise: Promise<DropDiagnosis | null> = anomaliesPromise
    .then(() => getDropDiagnosis(client.id))
    .catch(() => null);
  const sidePromise = Promise.all([
    getBudgetStatus(client.id),
    getLatestSummary(client.id),
    isDre ? getPacing(client.id) : Promise.resolve([] as PacingFlight[]),
    getDailyScore(client.id),
    // E-commerce: "where will this month land" belongs on the first screen.
    clientType === "ecommerce" ? getMonthPacing(client.id) : Promise.resolve(null),
  ]);
  // Engagement clients pace monthly goals instead (shops have revenue pacing).
  // A failed read just hides the card rather than failing the overview.
  const goalsPromise =
    clientType === "ecommerce"
      ? Promise.resolve([])
      : getEngagementGoals(client.id).catch(() => []);

  const [
    data,
    [budget, summary, pacing, score, monthPacing],
    events,
    agencyWork,
    yoy,
    engagementGoals,
    viewer,
    logoLook,
  ] = await Promise.all([
    dataPromise,
    sidePromise,
    getEvents(client.id, period.start, period.end),
    // A failed read just hides the "Co dla Ciebie zrobiliśmy" card.
    getRecentAgencyWork(client.id).catch(() => undefined),
    // Same window a year earlier; null (no lines, no option) on any error.
    loadEngagementYoY(client.id, period.start, period.end),
    goalsPromise,
    viewerPromise,
    // The layout read it already (request-deduped, cached per logo URL).
    getLogoLook(client.logoUrl),
  ]);
  const isAgency = viewer.isAgency;

  const isEcommerce = clientType === "ecommerce";
  const story = buildStory({
    kpis: data.kpis,
    trend: data.trend,
    ecommerce: isEcommerce ? data.ecommerce : null,
    includeSpend: true,
    yoy,
  });
  // Everything "are we on plan?" in one card; DRE's campaign flights too.
  const planRows = buildPlanRows({
    budget,
    goals: engagementGoals,
    monthPacing,
    flights: isDre ? pacing : [],
  });
  const showPlan = planRows.length > 0 || isAgency;
  // The details' metric tiles only add what the KPI tiles above don't show.
  const shownMetrics = story.facts
    .map((f) => f.key)
    .filter((k): k is GlossaryKey => ["spend", "clicks", "sessions", "cpc"].includes(k));

  const hero = buildHero({ kpis: data.kpis, ecommerce: isEcommerce ? data.ecommerce : null });

  // MER and "Co mówią platformy, a co sklep": shops only (null for everyone
  // else - engagement clients never see sales). MER is the tiles' own
  // numbers; the platforms' purchase claims stream in from one cached
  // ads_daily read, and a failed read just leaves them out.
  const merInput = merInputFrom(data, isEcommerce);
  const merClaims: Promise<PlatformClaims | null> | null =
    merInput && merWantsClaims(merInput)
      ? loadPlatformClaims(client.id, merInput.start, merInput.end).catch(() => null)
      : null;

  // Order (same as app/demo-full/page.tsx - keep in sync): hero (number,
  // sentence, status, range | AI card) -> KPI tiles + chart -> plan |
  // campaigns -> one "Pokaż szczegóły". Top-level children stay flat
  // siblings: presentation mode turns each into one slide. Each section has
  // its own boundary: one widget choking on odd data must not blank the page.
  return (
    <div className="space-y-8 px-4 py-6 sm:px-6 md:py-8">
      <PrintHeader
        clientName={client.name}
        periodLabel={data.rangeLabel}
        clientSlug={params.clientSlug}
        logoUrl={client.logoUrl}
      />
      {/* The top bar names the page; the heading stays for screen readers. */}
      <h1 className="sr-only">Przegląd - {client.name}</h1>

      {/* "Co nowego od Twojej ostatniej wizyty" after a 2+ day gap (streams in). */}
      <SectionBoundary name="overview/since-last-visit">
        <SinceLastVisit
          clientId={client.id}
          clientSlug={params.clientSlug}
          ecommerce={isEcommerce}
          viewer={viewerPromise}
          alerts={anomaliesPromise}
        />
      </SectionBoundary>

      {/* "Prezentuj" opens on these story slides (hidden otherwise). */}
      <PresentStory
        kpis={data.kpis}
        story={story}
        planRows={planRows}
        work={agencyWork?.entries}
        periodLabel={data.rangeLabel}
        brand={
          // The title slide opens with the client's logo (treated for the
          // dark stage - a black wordmark turns white) or their name.
          <ClientBrandMark
            name={client.name}
            slug={params.clientSlug}
            logoUrl={client.logoUrl}
            look={logoLook}
            className="h-[clamp(2.25rem,3.4vw,3.5rem)] max-w-[min(22rem,80vw)] text-foreground [&:not(img)]:h-[clamp(2rem,3vw,3rem)]"
            fallback={<span className="text-[clamp(1.25rem,2vw,2.25rem)] font-medium tracking-[-0.03em]">{client.name}</span>}
          />
        }
      />

      {/* Seasonal clients only (one cached read for the rest): streams in. */}
      <SectionBoundary name="overview/season">
        <SeasonOverviewCard
          clientId={client.id}
          clientSlug={params.clientSlug}
          showRevenue={client.clientType === "ecommerce"}
        />
      </SectionBoundary>

      <SectionBoundary name="overview/summary">
        <OverviewSummary
          story={story}
          periodLabel={data.rangeLabel}
          aiSummary={summary}
          hero={hero}
          // The period's own month: "Poprzedni miesiąc" opened in October
          // read "Październik 2026 · poprzedni miesiąc".
          kicker={heroKicker(data.rangeEnd, data.rangeLabel)}
          range={
            <DateRangePicker
              value={range}
              customFrom={custom?.start}
              customTo={custom?.end}
              align="start"
              size="lg"
            />
          }
          // Anomaly detection scans weeks of rows - stream the status in.
          status={
            <Suspense fallback={<StatusPill status={null} />}>
              <LiveStatus story={story} alerts={anomaliesPromise} />
            </Suspense>
          }
          alert={
            <Suspense fallback={null}>
              <LiveAlertLine
                alerts={anomaliesPromise}
                diagnosis={diagnosisPromise}
                href={`/${params.clientSlug}/alerty`}
              />
            </Suspense>
          }
          // The "Co jest do sprawdzenia?" chip needs the alerts: the card
          // streams in with them, without that chip until then.
          ai={
            <Suspense
              fallback={
                <OverviewAiCard
                  className="w-full"
                  summary={aiSummaryForCard(summary)}
                  questions={buildQuickAnswers({ story, planRows, alerts: null })}
                />
              }
            >
              <LiveAiCard story={story} planRows={planRows} summary={summary} alerts={anomaliesPromise} />
            </Suspense>
          }
        />
      </SectionBoundary>

      {/* Only when the key result dropped: why, checked on the scan's rows. */}
      <SectionBoundary name="overview/drop-diagnosis">
        <Suspense fallback={null}>
          <LiveDropDiagnosis diagnosis={diagnosisPromise} alerts={anomaliesPromise} clientId={client.id} />
        </Suspense>
      </SectionBoundary>

      <SectionBoundary name="overview/metrics">
        <OverviewMetrics
          facts={story.facts}
          periodLabel={data.rangeLabel}
          comparable={data.comparable !== false}
          trend={data.trend}
          prevTrend={data.prevTrend}
          events={events}
          autoEvents={data.autoEvents}
          yoy={yoy}
          forecast
          // Running campaign goals as tiles under the KPI row (streams in),
          // then a shop's MER card (what "Zwrot z reklam" means, against what
          // Meta and Google claim).
          afterTiles={
            <>
              <SectionBoundary name="overview/goal-tiles">
                <Suspense fallback={null}>
                  <LiveGoalTiles clientId={client.id} baseHref={`/${params.clientSlug}/alerty`} />
                </Suspense>
              </SectionBoundary>
              {merInput ? (
                <SectionBoundary name="overview/mer">
                  <MerSection input={merInput} claims={merClaims} />
                </SectionBoundary>
              ) : null}
            </>
          }
        />
      </SectionBoundary>

      {/* Plan + where the money goes, side by side (one slide). */}
      <div className="flex flex-wrap items-stretch gap-6">
        {showPlan ? (
          <SectionBoundary name="overview/plan">
            <PlanCard
              rows={planRows}
              budget={budget}
              clientSlug={params.clientSlug}
              isAgency={isAgency}
              setBudgetAction={setMonthlyBudget}
              showGoalsLink={!isEcommerce}
              className="min-w-0 flex-[1_1_22rem] animate-rise [--d:.85s]"
            />
          </SectionBoundary>
        ) : null}
        <div className="flex min-w-0 flex-[1.7_1_34rem] animate-rise [--d:1s] [&>section]:w-full">
          <SectionBoundary name="overview/campaigns">
            <TopCampaigns campaigns={data.campaigns} allHref={`/${params.clientSlug}/reklamy`} />
          </SectionBoundary>
        </div>
      </div>

      <OverviewDetails summary="Dobre wiadomości, rekordy, pozostałe wskaźniki, ocena dnia i co dla Ciebie zrobiliśmy.">
        <SectionBoundary name="overview/good-news">
          <GoodNews story={story} />
        </SectionBoundary>
        {/* History scan is cached but can be cold - never hold the page. */}
        <SectionBoundary name="overview/records">
          <Suspense fallback={null}>
            <RecordsSection clientId={client.id} ecommerce={isEcommerce} />
          </Suspense>
        </SectionBoundary>
        <SectionBoundary name="overview/kpis">
          <KpiCards
            kpis={data.kpis}
            trend={data.trend}
            periodLabel={data.rangeLabel}
            exclude={shownMetrics}
          />
        </SectionBoundary>
        {score ? (
          <SectionBoundary name="overview/score">
            <DailyScoreCard data={score} compact />
          </SectionBoundary>
        ) : null}
        {/* Anchor: the agency to-do list deep-links here; it opens the
            details on arrival. */}
        <div id="dzialania" className="scroll-mt-24">
          <SectionBoundary name="overview/agency-activity">
            <AgencyActivity
              work={agencyWork}
              autoEvents={data.autoEvents}
              isAgency={isAgency}
              clientSlug={params.clientSlug}
              action={isAgency ? <AddActivityButton clientSlug={params.clientSlug} /> : undefined}
            />
          </SectionBoundary>
        </div>
      </OverviewDetails>
    </div>
  );
}

async function LiveAiCard({
  story,
  planRows,
  summary,
  alerts,
}: {
  story: Story;
  planRows: PlanRow[];
  summary: AiSummary | null;
  alerts: Promise<Anomaly[]>;
}) {
  // A failed scan just leaves the alerts chip out.
  const list = await alerts.catch(() => null);
  return (
    <OverviewAiCard
      className="w-full"
      summary={aiSummaryForCard(summary)}
      questions={buildQuickAnswers({ story, planRows, alerts: list })}
    />
  );
}

async function LiveStatus({ story, alerts }: { story: Story; alerts: Promise<Anomaly[]> }) {
  // A failed scan shouldn't claim "all good" - fall back to the verdict only.
  const list = await alerts.catch(() => null);
  return <StatusPill status={overviewStatus(story, list ? attentionOf(list) : null)} />;
}

/**
 * "Dlaczego spadło?", pointing at the outage on the alert line or the data
 * gap of the layout's health notice when that is its leading cause, instead
 * of telling it twice (lib/alerts/overview-story planOverview).
 */
async function LiveDropDiagnosis({
  diagnosis,
  alerts,
  clientId,
}: {
  diagnosis: Promise<DropDiagnosis | null>;
  alerts: Promise<Anomaly[]>;
  clientId: string;
}) {
  const d = await diagnosis;
  if (!d) return null;
  const [list, noticed] = await Promise.all([
    alerts.catch(() => [] as Anomaly[]),
    // The layout's own read in this request (React cache).
    getNoticedSourcesForRequest(clientId),
  ]);
  const { seenAbove } = planOverview({ alerts: list, diagnosis: d, noticed });
  return <DropDiagnosisCard diagnosis={d} seenAbove={seenAbove} />;
}

/**
 * One open alert and "Wszystkie N" (the pill's count). The drop the
 * diagnosis card tells below stays off the line, so it waits for the
 * diagnosis too - the same request-cached scan, no extra reads.
 */
async function LiveAlertLine({
  alerts,
  diagnosis,
  href,
}: {
  alerts: Promise<Anomaly[]>;
  diagnosis: Promise<DropDiagnosis | null>;
  href: string;
}) {
  const [list, d] = await Promise.all([alerts.catch(() => [] as Anomaly[]), diagnosis]);
  const { lead, total } = planOverview({ alerts: list, diagnosis: d });
  return <AlertLine lead={lead} total={total} href={href} />;
}

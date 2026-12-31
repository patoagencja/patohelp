import { AiSummaryCard } from "@/components/dashboard/ai-summary-card";
import { AlertsDigest } from "@/components/dashboard/alerts-digest";
import { BudgetProgress } from "@/components/dashboard/budget-progress";
import { CampaignPositions } from "@/components/dashboard/campaign-positions";
import { DailyScoreCard } from "@/components/dashboard/daily-score";
import { DropDiagnosisCard } from "@/components/dashboard/drop-diagnosis";
import { KpiCards } from "@/components/dashboard/kpi-cards";
import { MainChart } from "@/components/dashboard/main-chart";
import { SinceLastVisitStrip } from "@/components/dashboard/since-last-visit-strip";
import { TickerBar } from "@/components/dashboard/ticker-bar";
import { TopCreatives } from "@/components/dashboard/top-creatives";
import { Devices } from "@/components/dashboard/website/devices";
import { TrafficSources } from "@/components/dashboard/website/traffic-sources";
import { getDemoDropDiagnosis, getDemoRecap } from "@/lib/demo/assistant";
import { getDemoDashboard } from "@/lib/demo/data";
import { getDemoSource } from "@/lib/demo/profile/store";

export const dynamic = "force-dynamic";

async function noop() {
  "use server";
}

export default async function DemoOnePager({
  searchParams,
}: {
  searchParams: { lang?: string };
}) {
  const lang = searchParams.lang === "en" ? "en" : "pl";
  const en = lang === "en";
  const src = await getDemoSource();
  const d = getDemoDashboard(src, lang);
  const recap = getDemoRecap(src, d.alerts, lang);
  const diagnosis = getDemoDropDiagnosis(src, lang);
  const q = en ? "?lang=en" : "";

  return (
    <>
      <div className="px-1">
        <p className="kick">{en ? "Overview · " : "Przegląd · "}{d.rangeLabel}</p>
        <h1 className="mt-2 text-[2.25rem] font-light leading-tight tracking-[-0.045em] sm:text-[2.75rem]">
          {en ? "Hi 👋" : "Cześć 👋"}
        </h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-ink-2">
          {en
            ? "All your marketing in one place — Meta, Google and GA4, refreshed automatically. (Demo view on sample data.)"
            : "Cały Twój marketing w jednym miejscu - Meta, Google i GA4, odświeżane automatycznie. (Widok demonstracyjny na przykładowych danych.)"}
        </p>
      </div>

      {/* "Co nowego od Twojej ostatniej wizyty" from a visit three days ago;
          "OK" only hides it. The full demo holds the details. */}
      {recap ? (
        <SinceLastVisitStrip
          recap={recap}
          clientSlug="demo-full"
          alertIds={null}
          remember={false}
          detailsHref={recap.target === "alerts" ? `/demo-full/alerty${q}` : `/demo-full/sprzedaz${q}`}
          lang={lang}
        />
      ) : null}

      <TickerBar campaigns={d.campaigns} />
      {d.score ? <DailyScoreCard data={d.score} lang={lang} /> : null}
      {diagnosis ? <DropDiagnosisCard diagnosis={diagnosis} lang={lang} /> : null}
      {/* The 30 days before as the dashed line, the campaign changes as
          markers - the same days the tiles below compare against. */}
      <MainChart
        trend={d.trend}
        prevTrend={d.prevTrend}
        events={[]}
        autoEvents={d.autoEvents}
        label={d.rangeLabel}
        lang={lang}
      />
      <KpiCards kpis={d.kpis} trend={d.trend} lang={lang} />
      <BudgetProgress
        budget={d.budget}
        clientSlug="demo"
        isAgency={false}
        setBudgetAction={noop}
        lang={lang}
      />
      <AlertsDigest alerts={d.alerts} clientSlug="demo" linkless lang={lang} />
      <CampaignPositions campaigns={d.campaigns} lang={lang} />
      <TopCreatives creatives={d.creatives} lang={lang} />

      <div className="grid gap-6 lg:grid-cols-2">
        <TrafficSources sources={d.website.sources} lang={lang} />
        <Devices devices={d.website.devices} lang={lang} />
      </div>

      <AiSummaryCard summary={d.summary} lang={lang} />

      <p className="pb-6 pt-2 text-center font-mono text-[11px] tracking-[0.06em] text-ink-3">
        {en ? "Demo view · sample data" : "Widok demonstracyjny · dane przykładowe"}
      </p>
    </>
  );
}

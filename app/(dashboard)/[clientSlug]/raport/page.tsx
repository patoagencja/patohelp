import { redirect } from "next/navigation";

import { DateRangePicker } from "@/components/dashboard/date-range-picker";
import {
  BarList,
  ContentSlide,
  CoverSlide,
  CreativesGrid,
  DECK_COLORS,
  DividerSlide,
  Donut,
  DualLineChart,
  LineChart,
  Stat,
} from "@/components/dashboard/report/deck";
import { ReportDeck } from "@/components/dashboard/report/report-deck";
import { PageHeader } from "@/components/ui/page-header";
import { ClientBrandMark } from "@/components/dashboard/client-brand-mark";
import { clientLogo } from "@/components/dashboard/client-logo";
import { regionPL } from "@/components/dashboard/website/audience";
import { getLogoLook } from "@/lib/branding/logo-look-fetch";
import { getClientBySlug } from "@/lib/dashboard/context";
import { getDemographics, genderLabel } from "@/lib/dashboard/demographics";
import { getWebsiteData } from "@/lib/dashboard/ga4-metrics";
import type { Kpi } from "@/lib/dashboard/metrics";
import {
  loadDashboardData,
  normalizeRange,
  parseCustomRange,
} from "@/lib/dashboard/metrics";
import { createClient } from "@/lib/supabase/server";
import { AD_PROVIDER_LABEL, type AdProvider } from "@/lib/types";
import {
  formatDateWarsaw,
  formatMoneyPLN,
  formatNumberPL,
  formatPercent,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

// Platforms in the deck charts take the earthy palette in a fixed order, so
// Meta is the same colour on the donut and the bar list.
const PROVIDER_DECK_COLOR: Record<AdProvider, string> = {
  meta_ads: DECK_COLORS[0],
  google_ads: DECK_COLORS[1],
  tiktok_ads: DECK_COLORS[2],
};

type Direction = "good" | "bad" | "neutral";

// Compact axis/label formatters so chart axes and the donut centre stay short.
const axisPln = (v: number) =>
  v >= 1000 ? `${(v / 1000).toFixed(1).replace(".", ",")} tys. zł` : `${Math.round(v)} zł`;
const axisNum = (v: number) =>
  v >= 1000 ? `${(v / 1000).toFixed(1).replace(".", ",")} tys.` : `${Math.round(v)}`;
const compactPln = (minorUnits: number) => {
  const v = minorUnits / 100;
  return v >= 1000
    ? `${(v / 1000).toFixed(1).replace(".", ",")} tys. zł`
    : formatMoneyPLN(minorUnits);
};

function deltaSub(kpi: Kpi, direction: Direction) {
  if (kpi.deltaPercent === null) return { text: "-", tone: "flat" as const };
  const r = Math.round(kpi.deltaPercent * 10) / 10;
  const label = `${r > 0 ? "+" : ""}${formatPercent(r, 1)} vs poprz.`;
  if (direction === "neutral" || r === 0) return { text: label, tone: "flat" as const };
  const good = direction === "good" ? r > 0 : r < 0;
  return { text: label, tone: good ? ("up" as const) : ("down" as const) };
}

export default async function RaportPage({
  params,
  searchParams,
}: {
  params: { clientSlug: string };
  searchParams: {
    range?: string;
    from?: string;
    to?: string;
  };
}) {
  // Shared per-request lookup (the layout asks the same question).
  const client = await getClientBySlug(params.clientSlug);

  if (!client) {
    redirect("/login");
  }
  const supabase = createClient();

  const range = normalizeRange(searchParams.range);
  const custom = parseCustomRange(searchParams.from, searchParams.to);
  const [data, website, demo, creatives, logoLook] = await Promise.all([
    loadDashboardData(client.id, range, custom?.start ?? null, custom?.end ?? null),
    getWebsiteData(client.id),
    getDemographics(client.id),
    supabase
      .from("creatives")
      .select("ad_name, thumbnail_url, spend_minor_units, ctr")
      .eq("client_id", client.id)
      .order("spend_minor_units", { ascending: false })
      .limit(4)
      .then((res) => res.data ?? []),
    getLogoLook(client.logoUrl),
  ]);

  const generatedAt = formatDateWarsaw(new Date(), "d MMM yyyy, HH:mm");
  const periodLabel = `${data.rangeStart} - ${data.rangeEnd}`;
  const foot = `${client.name} · ${periodLabel}`;

  // Per-platform aggregates from the campaign list.
  const platform: Record<AdProvider, { spend: number; clicks: number }> = {
    meta_ads: { spend: 0, clicks: 0 },
    google_ads: { spend: 0, clicks: 0 },
    tiktok_ads: { spend: 0, clicks: 0 },
  };
  for (const c of data.campaigns) {
    platform[c.provider].spend += c.spendMinorUnits;
    platform[c.provider].clicks += c.clicks;
  }
  const activePlatforms = (Object.keys(platform) as AdProvider[]).filter(
    (p) => platform[p].spend > 0
  );

  const topCampaigns = [...data.campaigns]
    .sort((a, b) => b.spendMinorUnits - a.spendMinorUnits)
    .slice(0, 8);

  const k = data.kpis;

  // Source breakdown total (for %), and the true period total from daily rows.
  const totalSessions = website.hasData
    ? website.sources.reduce((s, x) => s + x.sessions, 0)
    : 0;
  // Visits and engagement follow the report's range (the KPI slide shows the
  // same number); getWebsiteData is a fixed last-30-days read, so on "Poprzedni
  // miesiąc" / 90 days this slide used to contradict the KPI slide. Sources,
  // devices, pages and new/returning are 30-day snapshots - labelled as such.
  const sessionsTotal = k.sessions.value;
  const rangeEngagement = data.engagementRate ?? null;

  const genderTotal = demo.gender.reduce((s, g) => s + g.value, 0) || 1;
  const ageTotal = demo.age.reduce((s, a) => s + a.value, 0) || 1;
  const demoSource = (src: "meta" | "ga4" | null) =>
    src === "meta" ? "Wg wyświetleń reklam (Meta)" : "Wg wizyt na stronie (Google Analytics)";

  return (
    <div className="space-y-8 px-4 pb-6 pt-6 sm:px-6 md:pt-8">
      {/* Controls (not printed) */}
      <PageHeader
        className="print:hidden"
        eyebrow={<span className="kick">Raport · {data.rangeLabel}</span>}
        title="Raporty"
        description="Wyniki za wybrany okres w formie slajdów - do pokazania na spotkaniu albo pobrania."
        actions={
          <DateRangePicker
            value={range}
            customFrom={custom?.start}
            customTo={custom?.end}
          />
        }
      />

      <ReportDeck
        clientSlug={params.clientSlug}
        range={range}
        rangeLabel={data.rangeLabel}
        foot={foot}
      >
        {/* Cover - MUST stay first (AI summary is injected right after it) */}
        {(() => {
          const Logo = clientLogo(params.clientSlug);
          // The shared client lookup already carries the branding columns
          // (pre-0031 databases: none - the built-in logo / name-only cover),
          // so the deck no longer reads them separately.
          const uploaded = client.logoUrl;
          return (
            <CoverSlide
              title={Logo || uploaded ? "Raport" : `${client.name} - Raport`}
              eyebrow="Kampania online"
              period={periodLabel}
              monogram={client.name.slice(0, 3).toUpperCase()}
              logo={
                uploaded ? (
                  // Uploaded logos are usually drawn for light backgrounds:
                  // the dark treatment (a black wordmark turns white) keeps
                  // them readable on the dark cover, without a white plate.
                  <ClientBrandMark
                    name={client.name}
                    slug={params.clientSlug}
                    logoUrl={uploaded}
                    look={logoLook}
                    mode="dark"
                    className="h-8 max-w-[12rem]"
                  />
                ) : Logo ? (
                  <Logo className="h-9 w-auto" />
                ) : undefined
              }
            />
          );
        })()}

        {/* ── Section: media data ── */}
        <DividerSlide title="Dane mediowe" subtitle={periodLabel} />

        {/* KPI summary */}
        <ContentSlide
          title="Podsumowanie wyników"
          subtitle={data.rangeLabel}
          section="Dane mediowe"
          foot={foot}
        >
          <div className="grid h-full grid-cols-3 grid-rows-2 gap-4">
            <Stat
              label="Wydatki"
              value={formatMoneyPLN(k.spendMinorUnits.value)}
              {...(() => {
                const d = deltaSub(k.spendMinorUnits, "neutral");
                return { sub: d.text, tone: d.tone };
              })()}
            />
            <Stat
              label="Kliknięcia"
              value={formatNumberPL(k.clicks.value)}
              {...(() => {
                const d = deltaSub(k.clicks, "good");
                return { sub: d.text, tone: d.tone };
              })()}
            />
            <Stat
              label="Wizyty na stronie"
              value={k.sessions.value > 0 ? formatNumberPL(k.sessions.value) : "-"}
              {...(() => {
                const d = deltaSub(k.sessions, "good");
                return { sub: d.text, tone: d.tone };
              })()}
            />
            <Stat
              label="Klikalność (CTR)"
              value={formatPercent(k.ctr.value)}
              {...(() => {
                const d = deltaSub(k.ctr, "good");
                return { sub: d.text, tone: d.tone };
              })()}
            />
            <Stat
              label="Koszt kliknięcia"
              value={formatMoneyPLN(Math.round(k.cpcMinorUnits.value))}
              {...(() => {
                const d = deltaSub(k.cpcMinorUnits, "bad");
                return { sub: d.text, tone: d.tone };
              })()}
            />
            <Stat
              label="Konwersje"
              value={k.conversions.value > 0 ? formatNumberPL(k.conversions.value) : "-"}
              {...(() => {
                const d = deltaSub(k.conversions, "good");
                return { sub: d.text, tone: d.tone };
              })()}
            />
          </div>
        </ContentSlide>

        {/* Platform split */}
        <ContentSlide
          title="Podział wg platform"
          subtitle="Wydatki i kliknięcia: Meta / Google / TikTok"
          section="Dane mediowe"
          foot={foot}
        >
          <div className="grid h-full grid-cols-2 gap-10">
            <div className="flex flex-col">
              <p className="kick mb-3">
                Udział w wydatkach
              </p>
              <div className="min-h-0 flex-1">
                <Donut
                  centerLabel="wydatki"
                  centerValue={compactPln(
                    activePlatforms.reduce((s, p) => s + platform[p].spend, 0)
                  )}
                  items={activePlatforms.map((p) => ({
                    label: AD_PROVIDER_LABEL[p],
                    value: platform[p].spend,
                    display: formatMoneyPLN(platform[p].spend),
                    color: PROVIDER_DECK_COLOR[p],
                  }))}
                />
              </div>
            </div>
            <div>
              <p className="kick mb-3">Kliknięcia</p>
              <BarList
                items={activePlatforms.map((p) => ({
                  label: AD_PROVIDER_LABEL[p],
                  value: platform[p].clicks,
                  display: formatNumberPL(platform[p].clicks),
                  color: PROVIDER_DECK_COLOR[p],
                }))}
              />
            </div>
          </div>
        </ContentSlide>

        {/* Top campaigns */}
        {topCampaigns.length > 0 ? (
          <ContentSlide
            title="Najważniejsze kampanie"
            subtitle="Wg wydatków"
            section="Dane mediowe"
            foot={foot}
          >
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left font-mono text-[11px] uppercase tracking-[0.12em] text-ink-3">
                  <th className="py-2 pr-3 font-medium">Platforma</th>
                  <th className="py-2 pr-3 font-medium">Kampania</th>
                  <th className="py-2 pr-3 text-right font-medium">Wydatki</th>
                  <th className="py-2 pr-3 text-right font-medium">Kliknięcia</th>
                  <th className="py-2 text-right font-medium">Klikalność</th>
                </tr>
              </thead>
              <tbody>
                {topCampaigns.map((c) => (
                  <tr
                    key={`${c.provider}:${c.campaignId}`}
                    className="border-b border-line last:border-0"
                  >
                    <td className="py-2 pr-3 text-muted-foreground">
                      {AD_PROVIDER_LABEL[c.provider]}
                    </td>
                    <td className="max-w-[22rem] truncate py-2 pr-3" title={c.name}>
                      {c.name}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatMoneyPLN(c.spendMinorUnits)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatNumberPL(c.clicks)}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {formatPercent(c.ctr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ContentSlide>
        ) : null}

        {/* Top creatives */}
        {creatives.length > 0 ? (
          <ContentSlide
            title="Najlepsze reklamy"
            subtitle="Meta - wg wydatków"
            section="Dane mediowe"
            foot={foot}
          >
            <CreativesGrid
              items={creatives.map((c) => ({
                name: (c.ad_name as string) || "Reklama",
                thumbnailUrl: (c.thumbnail_url as string) || null,
                spendDisplay: formatMoneyPLN(Number(c.spend_minor_units)),
                ctrDisplay:
                  c.ctr != null ? formatPercent(Number(c.ctr)) : "-",
              }))}
            />
          </ContentSlide>
        ) : null}

        {/* Trend */}
        <ContentSlide
          title="Trend okresu"
          subtitle="Wydatki a wizyty na stronie"
          section="Dane mediowe"
          foot={foot}
        >
          <div className="flex h-full flex-col">
            <div className="mb-3 flex gap-5 text-xs">
              <span className="flex items-center gap-1.5">
                <span
                  className="inline-block h-2 w-4 rounded-full"
                  style={{ background: DECK_COLORS[0] }}
                />
                Wydatki
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="inline-block h-2 w-4 rounded-full"
                  style={{ background: DECK_COLORS[1] }}
                />
                Wizyty na stronie (GA4)
              </span>
            </div>
            <div className="min-h-0 flex-1">
              <DualLineChart
                a={{
                  values: data.trend.map((t) => t.spendMinorUnits / 100),
                  color: DECK_COLORS[0],
                  format: axisPln,
                }}
                b={{
                  values: data.trend.map((t) => t.sessions),
                  color: DECK_COLORS[1],
                  format: axisNum,
                }}
              />
            </div>
          </div>
        </ContentSlide>

        {/* ── Section: analytics ── */}
        <DividerSlide title="Dane z Google Analytics" subtitle={periodLabel} />

        {website.hasData ? (
          <>
            {/* Traffic overview */}
            <ContentSlide
              title="Ruch na stronie"
              subtitle={data.rangeLabel}
              section="Dane Analytics"
              foot={foot}
            >
              <div className="grid h-full grid-cols-2 gap-8">
                <div className="grid grid-cols-2 content-start gap-4">
                  <Stat label="Wizyty na stronie" value={formatNumberPL(sessionsTotal)} />
                  <Stat
                    label="Zainteresowani goście"
                    value={
                      rangeEngagement !== null ? formatPercent(rangeEngagement) : "-"
                    }
                  />
                  <Stat
                    label="Nowi (ostatnie 30 dni)"
                    value={formatNumberPL(website.newVsReturning.newUsers)}
                  />
                  <Stat
                    label="Powracający (ostatnie 30 dni)"
                    value={formatNumberPL(website.newVsReturning.returningUsers)}
                  />
                </div>
                <div className="flex flex-col">
                  <p className="kick mb-2">
                    Wizyty na stronie dzień po dniu
                  </p>
                  <div className="min-h-0 flex-1">
                    <LineChart
                      values={data.trend.map((t) => t.sessions)}
                      color={DECK_COLORS[0]}
                      format={axisNum}
                    />
                  </div>
                </div>
              </div>
            </ContentSlide>

            {/* Sources */}
            <ContentSlide
              title="Źródła ruchu"
              subtitle="Wizyty na stronie wg źródła · ostatnie 30 dni"
              section="Dane Analytics"
              foot={foot}
            >
              <BarList
                items={website.sources
                  .slice()
                  .sort((a, b) => b.sessions - a.sessions)
                  .map((s) => ({
                    label: s.category,
                    value: s.sessions,
                    display: `${formatNumberPL(s.sessions)}${
                      totalSessions > 0
                        ? ` (${Math.round((s.sessions / totalSessions) * 100)}%)`
                        : ""
                    }`,
                  }))}
              />
            </ContentSlide>

            {/* Devices + top pages */}
            <ContentSlide
              title="Urządzenia i podstrony"
              subtitle="Ostatnie 30 dni"
              section="Dane Analytics"
              foot={foot}
            >
              <div className="grid h-full grid-cols-2 gap-10">
                <div>
                  <p className="kick mb-3">Urządzenia</p>
                  <BarList
                    items={website.devices
                      .slice()
                      .sort((a, b) => b.sessions - a.sessions)
                      .map((d) => ({
                        label: d.device,
                        value: d.sessions,
                        display: formatNumberPL(d.sessions),
                      }))}
                  />
                </div>
                <div>
                  <p className="kick mb-3">
                    Najczęściej odwiedzane
                  </p>
                  <ol className="space-y-1.5 text-sm">
                    {website.topPages.slice(0, 5).map((p, i) => (
                      <li key={p.path} className="flex gap-2">
                        <span className="text-muted-foreground">{i + 1}.</span>
                        <span className="flex-1 truncate" title={p.path}>
                          {p.path}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {formatNumberPL(p.views)}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </ContentSlide>
          </>
        ) : (
          <ContentSlide title="Ruch na stronie" section="Dane Analytics" foot={foot}>
            <p className="max-w-xl text-base leading-relaxed text-muted-foreground">
              Dane z Google Analytics nie są jeszcze dostępne dla tego okresu. Po
              pierwszej synchronizacji pojawią się tu źródła ruchu, urządzenia i
              podstrony.
            </p>
          </ContentSlide>
        )}

        {/* ── Section: demographics ── */}
        {demo.hasData ? (
          <>
            <DividerSlide title="Demografia" subtitle={periodLabel} />

            {demo.gender.length > 0 ? (
              <ContentSlide
                title="Demografia - płeć"
                subtitle={demoSource(demo.genderSource)}
                section="Demografia"
                foot={foot}
              >
                <Donut
                  centerLabel="odbiorcy"
                  items={demo.gender.map((g, i) => ({
                    label: genderLabel(g.bucket),
                    value: g.value,
                    display: `${Math.round((g.value / genderTotal) * 100)}%`,
                    color: DECK_COLORS[i % DECK_COLORS.length],
                  }))}
                />
              </ContentSlide>
            ) : null}

            {demo.age.length > 0 ? (
              <ContentSlide
                title="Demografia - wiek"
                subtitle={demoSource(demo.ageSource)}
                section="Demografia"
                foot={foot}
              >
                <BarList
                  items={demo.age.map((a) => ({
                    label: a.bucket,
                    value: a.value,
                    display: `${Math.round((a.value / ageTotal) * 100)}%`,
                    color: DECK_COLORS[0],
                  }))}
                />
              </ContentSlide>
            ) : null}

            {demo.geo.length > 0 ? (
              <ContentSlide
                title="Geografia"
                subtitle="Wizyty na stronie wg regionu"
                section="Demografia"
                foot={foot}
              >
                <BarList
                  items={demo.geo.map((r) => ({
                    label: regionPL(r.bucket),
                    value: r.value,
                    display: formatNumberPL(r.value),
                  }))}
                />
              </ContentSlide>
            ) : null}
          </>
        ) : null}

        {/* Closing */}
        <DividerSlide
          title="Dziękujemy"
          subtitle={`Przygotowane przez patoagencja · wygenerowano ${generatedAt}`}
        />
      </ReportDeck>
    </div>
  );
}

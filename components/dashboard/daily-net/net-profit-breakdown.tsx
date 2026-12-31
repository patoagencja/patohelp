import { Suspense } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown } from "lucide-react";

import { Shimmer } from "@/components/dashboard/skeletons";
import {
  campaignNotes,
  type CampaignProfit,
  type CampaignProfitResult,
  defaultRowNote,
  MAX_CAMPAIGN_DAYS,
  MIN_CAMPAIGN_DAYS,
  PLATFORM_LABEL,
  type ProductProfitTable,
} from "@/lib/net-profit/breakdown";
import { type NetProfitView, type NetProfitYearAgo, pctPl, pluralPl } from "@/lib/net-profit/calc";
import { cn, formatPlnWhole } from "@/lib/utils";

// "Zysk netto", step 2 (lib/net-profit/breakdown.ts): the year-ago line in
// the card, where the goods profit comes from product by product, and which
// campaigns earn or lose after every cost. Server components; the campaign
// card streams in (its campaign read is the slowest part of the page).

const signedMoney = (minor: number) => `${minor < 0 ? "−" : ""}${formatPlnWhole(Math.abs(minor))}`;
/** "+4 100 zł" / "−900 zł" */
const plusMoney = (minor: number) => `${minor > 0 ? "+" : minor < 0 ? "−" : ""}${formatPlnWhole(Math.abs(minor))}`;
const pct0 = (n: number) => `${Math.round(n).toLocaleString("pl-PL")}%`;
const fullDate = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

const DETAILS_SUMMARY =
  "-ml-2 inline-flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-full px-2 text-[13px] font-medium text-ink-2 transition-colors duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none [&::-webkit-details-marker]:hidden";

function HowWeCount({ notes }: { notes: readonly string[] }) {
  return (
    <details className="group mt-1">
      <summary className={DETAILS_SUMMARY}>
        <span className="group-open:hidden">Jak to liczymy</span>
        <span className="hidden group-open:inline">Zwiń</span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <ul className="mt-1.5 space-y-2 rounded-[18px] bg-chip px-4 py-3.5 text-[13px] leading-relaxed text-ink-2 sm:px-5">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </details>
  );
}

// ------------------------------------------------------------ a year ago

/**
 * Under the card's number: this period's net profit against the matched
 * days a year back, with today's margins and rates on both sides. Nothing
 * when last year's sales aren't in the panel (the page says so above).
 */
export function YearAgoLine({ data, lyWord }: { data: NetProfitYearAgo | null | undefined; lyWord: string }) {
  if (!data || data.status === "no-sales") return null;
  if (data.status === "no-ads") {
    return (
      <p className="mt-3 text-pretty text-[13px] leading-relaxed text-ink-3">
        {capitalize(lyWord)}: brak wydatków na reklamy w panelu, więc zysku netto z tamtych dni nie porównujemy.
      </p>
    );
  }
  const { diff, pct, ly } = data;
  const tone = diff === 0 ? "flat" : diff > 0 ? "good" : "bad";
  const delta = pct !== null ? pct0(Math.abs(pct * 100)) : formatPlnWhole(Math.abs(diff));
  const label = `${diff > 0 ? "więcej" : diff < 0 ? "mniej" : "tyle samo"} niż ${lyWord}`;
  return (
    <div className="mt-3.5 space-y-1">
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13.5px] tabular-nums">
        <span
          className={cn(
            "inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold",
            tone === "good" ? "bg-positive-soft text-positive" : tone === "bad" ? "bg-negative-soft text-negative" : "bg-chip text-ink-2"
          )}
        >
          {tone === "good" ? (
            <ArrowUpRight aria-hidden className="h-3.5 w-3.5" strokeWidth={2.4} />
          ) : tone === "bad" ? (
            <ArrowDownRight aria-hidden className="h-3.5 w-3.5" strokeWidth={2.4} />
          ) : null}
          {diff === 0 ? "bez zmian" : delta}
          <span className="sr-only"> {label}</span>
        </span>
        <span className="text-ink-2">
          {lyWord}: <span className="font-medium text-foreground">{signedMoney(ly.net)}</span>
          {diff !== 0 ? <> · {plusMoney(diff)}</> : null}
        </span>
      </p>
      <p className="text-pretty text-[12.5px] leading-relaxed text-ink-3">
        {data.basis === "matched"
          ? `Porównujemy ${data.days} ${data.days === 1 ? "dzień" : "dni"} ze sprzedażą w obu latach (${fullDate(data.lyFrom)} - ${fullDate(data.lyTo)}), z dzisiejszymi marżami i stawkami.`
          : `Te same dni rok wcześniej (${fullDate(data.lyFrom)} - ${fullDate(data.lyTo)}), z dzisiejszymi marżami i stawkami.`}
      </p>
    </div>
  );
}

const capitalize = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

// ------------------------------------------------------------- products

/**
 * "Zysk na produktach": the goods profit (sales without VAT x margin)
 * product by product over the card's days, the default margin's part in one
 * row at the bottom. A share bar per row; every figure is printed, so
 * nothing rests on the bar alone.
 */
export function ProductProfitCard({ table, view }: { table: ProductProfitTable; view: NetProfitView }) {
  const vat = view.settings.vatPct > 0;
  const th = "px-2 py-2.5 text-right font-medium whitespace-nowrap sm:px-3";
  // Top-aligned: a name can take two lines (and a caption), the figures sit on its first.
  const td = "px-2 py-3 text-right align-top whitespace-nowrap sm:px-3";
  return (
    <section aria-labelledby="zysk-produkty" className="glass min-w-0 rounded-tile p-5 animate-rise sm:p-6">
      <h3 id="zysk-produkty" className="kick">
        Zysk na produktach
      </h3>
      <p className="mt-2 text-pretty text-[13px] leading-relaxed text-ink-2">
        Ile zarabiasz na samym towarze: sprzedaż{vat ? " bez VAT" : ""} × marża, przed zwrotami, prowizjami i reklamami. Bez dzisiaj.
      </p>
      <div className="-mx-2 mt-3 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[13.5px] tabular-nums">
          <caption className="sr-only">Zysk na towarze według produktów, z marżą i udziałem w zysku</caption>
          <thead className="text-xs text-ink-3">
            <tr className="[&>th]:border-b [&>th]:border-line">
              <th scope="col" className="w-full px-2 py-2.5 text-left font-medium sm:px-3">
                Produkt
              </th>
              <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                Przychód
              </th>
              <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                Marża
              </th>
              <th scope="col" className={th}>
                Zysk
              </th>
              <th scope="col" className={th}>
                Udział
              </th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r) => {
              const grouped = r.kind !== "product";
              const caption =
                r.kind === "default" ? defaultRowNote(table) : r.kind === "more" ? `${r.count} ${pluralPl(r.count, "produkt", "produkty", "produktów")} z marżą z pliku` : null;
              return (
                <tr key={r.key} className="[&>td]:border-b [&>td]:border-line [&>th]:border-b [&>th]:border-line">
                  <th scope="row" className="px-2 py-3 text-left align-top font-normal sm:px-3">
                    <span className={cn("line-clamp-2 break-words", grouped ? "text-ink-2" : "font-medium text-foreground")} title={r.name}>
                      {r.name}
                    </span>
                    {caption ? <span className="block text-[12px] text-ink-3">{caption}</span> : null}
                    <span className="block text-[12px] text-ink-3 sm:hidden">
                      {formatPlnWhole(r.revenue)} · marża {pctPl(r.marginPct)}
                    </span>
                  </th>
                  <td className={cn(td, "hidden text-ink-2 sm:table-cell")}>{formatPlnWhole(r.revenue)}</td>
                  <td className={cn(td, "hidden sm:table-cell", grouped ? "text-ink-3" : "text-ink-2")}>
                    {r.kind === "more" ? "śr. " : ""}
                    {pctPl(r.marginPct)}
                  </td>
                  <td className={cn(td, "font-medium text-foreground")}>{formatPlnWhole(r.profit)}</td>
                  <td className={td}>
                    {/* align-top: an inline-flex box takes its baseline from the bar, which has no text. */}
                    <span className="inline-flex items-center gap-2.5 align-top">
                      <span aria-hidden className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-chip sm:block lg:w-32">
                        <span
                          className={cn("block h-full rounded-full", r.kind === "default" ? "bg-chart-muted" : "bg-lime")}
                          style={{ width: `${Math.max(r.sharePct, r.profit > 0 ? 3 : 0)}%` }}
                        />
                      </span>
                      <span className="w-9 text-ink-2">{r.sharePct}%</span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="font-semibold">
            <tr>
              <th scope="row" className="px-2 pt-3 text-left align-top sm:px-3">
                Razem
                <span className="block text-[12px] font-normal text-ink-3 sm:hidden">
                  {formatPlnWhole(table.total.revenue)}
                  {table.total.marginPct !== null ? ` · śr. marża ${pctPl(table.total.marginPct)}` : ""}
                </span>
              </th>
              <td className={cn(td, "hidden pt-3 sm:table-cell")}>{formatPlnWhole(table.total.revenue)}</td>
              <td className={cn(td, "hidden pt-3 font-normal text-ink-2 sm:table-cell")}>
                {table.total.marginPct !== null ? `śr. ${pctPl(table.total.marginPct)}` : "-"}
              </td>
              <td className={cn(td, "pt-3")}>{formatPlnWhole(table.total.profit)}</td>
              <td className={cn(td, "pt-3 font-normal text-ink-2")}>100%</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

// ------------------------------------------------------------ campaigns

function CampaignRow({ c }: { c: CampaignProfit }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-[14px] font-medium leading-snug text-foreground" title={c.name}>
          {c.name}
        </p>
        <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3 tabular-nums">
          <span className="text-ink-2">{PLATFORM_LABEL[c.platform]}</span> · wydatki {formatPlnWhole(c.spend)} · sprzedaż ok.{" "}
          {formatPlnWhole(c.revenue)}
          {c.basis === "spend" ? <span title="Platforma nie podaje wartości zakupów - część sprzedaży według udziału w wydatkach">*</span> : null}
        </p>
      </div>
      <p className={cn("whitespace-nowrap pt-px text-right text-[15px] font-semibold tabular-nums", c.net < 0 ? "text-negative" : "text-positive")}>
        {plusMoney(c.net)}
      </p>
    </li>
  );
}

function CampaignList({ title, tone, items, empty }: { title: string; tone: "good" | "bad"; items: CampaignProfit[]; empty: string }) {
  return (
    <div className="min-w-0">
      <h4 className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.08em] text-ink-3">
        <span aria-hidden className={cn("h-2 w-2 rounded-full", tone === "good" ? "bg-lime" : "bg-negative")} />
        {title}
      </h4>
      {items.length ? (
        <ul className="mt-1 divide-y divide-[var(--line)]">
          {items.map((c) => (
            <CampaignRow key={c.key} c={c} />
          ))}
        </ul>
      ) : (
        <p className="mt-2.5 text-[13px] text-ink-3">{empty}</p>
      )}
    </div>
  );
}

const CAMPAIGN_HEAD = (
  <>
    <h3 id="zysk-kampanie" className="kick">
      Zysk netto na kampaniach
    </h3>
    <p className="mt-2 text-pretty text-[13px] leading-relaxed text-ink-2">
      <span className="font-medium text-foreground">Szacunek:</span> sprzedaż sklepu podzielona według tego, co raportują platformy.
    </p>
  </>
);

function CampaignShell({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby="zysk-kampanie" className="glass min-w-0 rounded-tile p-5 animate-rise sm:p-6">
      {CAMPAIGN_HEAD}
      {children}
    </section>
  );
}

function campaignMessage(result: Exclude<CampaignProfitResult, { status: "ok" }>): string {
  switch (result.status) {
    case "short":
      return `Podział na kampanie pokażemy od ${MIN_CAMPAIGN_DAYS} dni ze sprzedażą (teraz ${result.days}): platformy liczą zakup w dniu kontaktu z reklamą, a sklep w dniu zamówienia, więc z kilku dni wyszedłby przypadek.`;
    case "long":
      return `Kampanie liczymy dla okresów do ${Math.floor(MAX_CAMPAIGN_DAYS / 31)} miesięcy - wybierz krótszy zakres.`;
    case "no-value":
      return "Platformy nie podają wartości zakupów za ten okres, więc sprzedaży sklepu nie da się uczciwie podzielić na kampanie. Sprawdź, czy piksel i konwersje zakupu przesyłają wartość zamówienia.";
    case "no-campaigns":
      return "W dniach ze sprzedażą nie było wydatków na kampanie Meta, Google ani TikTok.";
    case "failed":
      return "Nie udało się wczytać kampanii - odśwież stronę za chwilę.";
  }
}

/** Campaigns that earn and that lose after every cost, with how the split works behind "Jak to liczymy". */
export function CampaignProfitCard({ result, view }: { result: CampaignProfitResult; view: NetProfitView }) {
  if (result.status !== "ok") {
    return (
      <CampaignShell>
        <p className="mt-4 rounded-[18px] bg-chip px-4 py-3 text-[13px] leading-relaxed text-ink-2">{campaignMessage(result)}</p>
      </CampaignShell>
    );
  }
  const v = result.view;
  const n = v.campaigns.length;
  return (
    <CampaignShell>
      <div className="mt-4 grid gap-x-10 gap-y-5 lg:grid-cols-2">
        <CampaignList title="Zarabiają" tone="good" items={v.earners} empty="Żadna kampania nie zarabia po wszystkich kosztach." />
        <CampaignList title="Tracą po kosztach" tone="bad" items={v.losers} empty="Żadna kampania nie traci po wszystkich kosztach." />
      </div>
      <p className="mt-4 border-t border-line pt-3.5 text-pretty text-[13px] leading-relaxed text-ink-2 tabular-nums">
        {n} {pluralPl(n, "kampania", "kampanie", "kampanii")} razem: sprzedaż ok.{" "}
        {formatPlnWhole(v.revenue)}, wydatki {formatPlnWhole(v.spend)}, zysk netto{" "}
        <span className={cn("font-medium", v.net < 0 ? "text-negative" : "text-foreground")}>{signedMoney(v.net)}</span>.
        {v.rest > 0 ? ` Pozostałe ${v.rest} - blisko zera albo poza listą.` : ""}
        {v.bySpend.length ? " * według udziału w wydatkach." : ""}
      </p>
      <HowWeCount notes={campaignNotes(v, view.settings)} />
    </CampaignShell>
  );
}

function CampaignSkeleton() {
  return (
    <CampaignShell>
      <div className="mt-5 space-y-4" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <div className="flex-1 space-y-2">
              <Shimmer className="h-3.5 w-3/5" />
              <Shimmer className="h-3 w-2/5" />
            </div>
            <Shimmer className="h-4 w-16" />
          </div>
        ))}
      </div>
      <span className="sr-only">Wczytuję kampanie</span>
    </CampaignShell>
  );
}

async function CampaignAwait({ source, view }: { source: Promise<CampaignProfitResult | null>; view: NetProfitView }) {
  const result = await source;
  return result ? <CampaignProfitCard result={result} view={view} /> : null;
}

/** The campaign card, streamed in on the live page (a promise), at once in the demo (a value). */
export function CampaignProfitSlot({
  source,
  view,
}: {
  source: CampaignProfitResult | Promise<CampaignProfitResult | null>;
  view: NetProfitView;
}) {
  if (!(source instanceof Promise)) return <CampaignProfitCard result={source} view={view} />;
  return (
    <Suspense fallback={<CampaignSkeleton />}>
      <CampaignAwait source={source} view={view} />
    </Suspense>
  );
}

import { Ping } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

import { Section, SectionIntro } from "./section-intro";

// "Typowy dashboard": a made-up, deliberately crowded reporting screen - no
// real product, brand or account. Tiny columns of abbreviations, filters
// nobody reads and a row of small charts. Decorative (aria-hidden); the
// figure's caption says what it shows.

const TABS = ["Kampanie", "Zestawy reklam", "Reklamy", "Odbiorcy", "Umiejscowienia", "Atrybucja", "Niestandardowe"];
const FILTERS = [
  "Ostatnie 28 dni",
  "Porównaj: poprz. okres",
  "Kolumny: Skuteczność i kliknięcia",
  "Podział: wiek, płeć",
  "Okno atrybucji: 7 dni klik., 1 dzień wyśw.",
  "Filtry (3)",
  "Eksportuj",
];
const MINI_CHARTS = [
  { label: "CPM", value: "18,42", points: "0,12 8,10 16,13 24,7 32,9 40,4 48,8 56,6", tone: "text-chart-1" },
  { label: "CTR (link)", value: "1,07%", points: "0,9 8,11 16,6 24,10 32,5 40,9 48,7 56,11", tone: "text-chart-4" },
  { label: "CPA", value: "41,30", points: "0,5 8,8 16,7 24,12 32,9 40,13 48,10 56,14", tone: "text-chart-3" },
  { label: "ROAS", value: "3,82", points: "0,13 8,9 16,11 24,6 32,8 40,5 48,9 56,4", tone: "text-chart-2" },
  { label: "Częst.", value: "2,61", points: "0,10 8,9 16,9 24,7 32,8 40,6 48,6 56,5", tone: "text-chart-5" },
];
const COLUMNS = ["Kampania", "Stan", "Budżet", "Wyśw.", "Zasięg", "Częst.", "CPM", "Klik.", "CTR", "CPC", "Konw.", "CVR", "CPA", "ROAS", "Wart. konw.", "IS"];
const ROWS: string[][] = [
  ["PROSP_PL_LAL1%_ADV+_v3", "Akt.", "450,00", "182 403", "71 210", "2,56", "17,92", "2 114", "1,16%", "1,55", "61", "2,89%", "53,61", "3,41", "11 152", "-"],
  ["RMK_14D_DPA_KATALOG", "Akt.", "300,00", "96 117", "22 805", "4,21", "21,40", "1 640", "1,71%", "1,25", "88", "5,37%", "23,37", "6,02", "12 389", "-"],
  ["SRCH_BRAND_EXACT_PL", "Akt.", "120,00", "14 922", "-", "-", "38,10", "2 905", "19,47%", "0,20", "131", "4,51%", "4,34", "18,7", "10 631", "88,1%"],
  ["PMAX_ALL_FEED_tROAS450", "Ogr.", "800,00", "301 588", "-", "-", "9,87", "3 317", "1,10%", "0,90", "102", "3,08%", "29,18", "4,47", "13 302", "41,6%"],
  ["DG_PROMO_Q4_TEST_B", "Nauka", "200,00", "77 004", "51 330", "1,50", "12,15", "702", "0,91%", "1,33", "9", "1,28%", "103,9", "0,98", "917", "-"],
  ["YT_INSTREAM_AWARENESS", "Akt.", "150,00", "211 870", "143 002", "1,48", "4,02", "388", "0,18%", "2,19", "3", "0,77%", "283,9", "0,31", "264", "-"],
  ["PROSP_INT_BROAD_v7", "Wstrz.", "0,00", "41 336", "30 115", "1,37", "15,61", "512", "1,24%", "1,26", "14", "2,73%", "46,08", "2,77", "1 787", "-"],
  ["RMK_ATC_7D_KARUZELA", "Akt.", "90,00", "28 450", "6 102", "4,66", "24,77", "611", "2,15%", "1,15", "37", "6,06%", "19,04", "7,12", "5 016", "-"],
  ["SRCH_GENERIC_BMM_v2", "Akt.", "250,00", "33 118", "-", "-", "29,64", "1 077", "3,25%", "0,91", "29", "2,69%", "33,85", "2,94", "2 886", "37,9%"],
  ["PROSP_LAL3%_VIDEO_15s", "Akt.", "180,00", "120 448", "66 980", "1,80", "11,20", "934", "0,78%", "1,44", "18", "1,93%", "74,94", "1,46", "1 970", "-"],
];

function ClutteredDashboard() {
  return (
    <div
      aria-hidden
      className="pointer-events-none select-none overflow-hidden rounded-[18px] border border-line bg-card text-[8px] leading-tight text-muted-foreground sm:text-[9px]"
    >
      <div className="flex gap-1 overflow-hidden whitespace-nowrap border-b border-line px-2 py-1.5">
        {TABS.map((tab, i) => (
          <span key={tab} className={cn("rounded px-1.5 py-0.5", i === 0 ? "bg-foreground/10 font-semibold text-foreground" : "bg-chip")}>
            {tab}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-1 px-2 py-1.5">
        {FILTERS.map((f) => (
          <span key={f} className="whitespace-nowrap rounded border border-line px-1.5 py-0.5">
            {f} ▾
          </span>
        ))}
      </div>
      <div className="grid grid-cols-5 gap-1 px-2 pb-1.5">
        {MINI_CHARTS.map((c) => (
          <div key={c.label} className="min-w-0 rounded border border-line p-1">
            <div className="flex justify-between gap-1">
              <span className="truncate">{c.label}</span>
              <span className="font-semibold text-foreground">{c.value}</span>
            </div>
            <svg viewBox="0 0 56 16" preserveAspectRatio="none" className={cn("mt-0.5 h-3.5 w-full", c.tone)}>
              <polyline points={c.points} fill="none" stroke="currentColor" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
        ))}
      </div>
      <table className="w-max min-w-full border-t border-line">
        <thead>
          <tr className="bg-chip">
            {COLUMNS.map((c) => (
              <th key={c} scope="col" className="whitespace-nowrap px-1.5 py-1 text-right font-semibold first:text-left">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row[0]} className="border-t border-line">
              {row.map((cell, i) => (
                <td key={i} className={cn("whitespace-nowrap px-1.5 py-[3px] text-right tabular-nums", i === 0 && "text-left text-foreground")}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// "Kaleido": the same question answered the way the panel does it - the
// "Dziś" brief's sentence over the three numbers of "Wynik dzień po dniu".
// Sample figures (23 480 - 4 120 = 19 360), labelled as such.

const ANSWER = [
  { label: "Przychód", value: "23 480 zł" },
  { label: "Reklamy razem", value: "4 120 zł" },
  { label: "Zostaje po reklamach", value: "19 360 zł", strong: true },
];

function KaleidoAnswer() {
  return (
    <div className="glass rounded-[24px] p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="kick">Wczoraj · czwartek</span>
        <span className="inline-flex min-h-8 items-center gap-2 rounded-full bg-chip py-1 pl-3 pr-3.5 text-[13px] font-medium text-foreground">
          <Ping tone="lime" still />
          Lepiej niż zwykle
        </span>
      </div>
      <p className="mt-4 text-pretty text-[21px] leading-snug tracking-[-0.02em] text-ink-2 sm:text-[25px]">
        Reklamy kosztowały <strong className="font-medium text-foreground">4&nbsp;120&nbsp;zł</strong>, a&nbsp;sklep sprzedał za{" "}
        <strong className="font-medium text-foreground">23&nbsp;480&nbsp;zł</strong>&nbsp;-{" "}
        <strong className="font-medium text-foreground">o&nbsp;12% więcej</strong> niż zwykle w&nbsp;czwartki.
      </p>
      <dl className="mt-6 grid gap-2 sm:grid-cols-3">
        {ANSWER.map((a) => (
          <div
            key={a.label}
            className={cn(
              "flex items-baseline justify-between gap-3 rounded-[18px] px-4 py-3 sm:block",
              a.strong ? "bg-lime-soft" : "bg-chip"
            )}
          >
            <dt className="text-[13px] text-ink-2">{a.label}</dt>
            <dd className={cn("text-[20px] font-medium tracking-[-0.03em] text-foreground sm:mt-1 sm:text-[22px]", a.strong && "text-positive")}>
              {a.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-[12.5px] text-ink-3">Dane przykładowe.</p>
    </div>
  );
}

export function Comparison() {
  return (
    <Section id="porownanie" labelledBy="porownanie-title">
      <SectionIntro id="porownanie-title" kick="Typowy dashboard kontra Kaleido" title="Jedno pytanie: ile wczoraj wydaliśmy i czy się opłaciło?">
        W typowym panelu odpowiedź trzeba złożyć z kilkunastu kolumn skrótów. W Kaleido widać ją w kilka sekund&nbsp;- zwykłymi słowami.
      </SectionIntro>
      <div className="mt-10 grid items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <figure className="min-w-0">
          <figcaption className="mb-3 flex items-baseline justify-between gap-3">
            <span className="text-[17px] font-medium tracking-[-0.02em] text-foreground">Typowy dashboard</span>
            <span className="text-[13px] text-ink-3">kilkanaście kolumn, same skróty</span>
          </figcaption>
          <p className="sr-only">
            Przykład zatłoczonego panelu raportowego: zakładki, siedem filtrów, pięć małych wykresów i tabela z szesnastoma kolumnami skrótów,
            takich jak CPM, CTR, CPA i ROAS.
          </p>
          <ClutteredDashboard />
        </figure>
        <figure className="min-w-0">
          <figcaption className="mb-3 flex items-baseline justify-between gap-3">
            <span className="text-[17px] font-medium tracking-[-0.02em] text-foreground">Kaleido</span>
            <span className="text-[13px] text-ink-3">jedno zdanie i trzy liczby</span>
          </figcaption>
          <KaleidoAnswer />
        </figure>
      </div>
    </Section>
  );
}

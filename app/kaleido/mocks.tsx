import {
  ArrowRightLeft,
  CalendarClock,
  Check,
  CircleAlert,
  CircleCheck,
  CircleX,
  Flame,
  History,
  ListChecks,
  TrendingUp,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import { Ping } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

// HTML/CSS pictures of panel screens that have no screenshot yet, drawn with
// the panel's own tokens so they read as the product in both themes. All
// data is made up: the demo shop Mediaspec (electronics and home appliances,
// lib/demo/brand.ts) and its campaign names in the agency's convention.
// Decorative: each picture is aria-hidden and its frame carries a one-line
// description for screen readers (see <MockFigure>).

// ---- shared bits ----------------------------------------------------------------

/** A picture of the panel: hidden from screen readers, described by `alt`. */
export function MockFigure({ alt, className, children }: { alt: string; className?: string; children: React.ReactNode }) {
  return (
    <figure className={cn("min-w-0", className)}>
      <figcaption className="sr-only">{alt}</figcaption>
      <div aria-hidden className="pointer-events-none select-none">
        {children}
      </div>
    </figure>
  );
}

/** A white panel card, the way a section sits on a screen of the panel. */
function PanelCard({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("rounded-[22px] border border-line bg-card p-4 shadow-card sm:p-5", className)}>{children}</div>;
}

function Chip({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full bg-chip px-2.5 text-[11.5px] font-medium text-ink-2", className)}>
      {children}
    </span>
  );
}

// ---- assistant nudges -------------------------------------------------------------

type NudgeTone = "warn" | "fatigue" | "spike" | "todo" | "soon";

const NUDGE_TONE: Record<NudgeTone, { icon: LucideIcon; tile: string }> = {
  warn: { icon: TriangleAlert, tile: "bg-negative-soft text-negative" },
  fatigue: { icon: Flame, tile: "bg-warning-soft text-warning" },
  spike: { icon: TrendingUp, tile: "bg-negative-soft text-negative" },
  todo: { icon: ListChecks, tile: "bg-lime-soft text-positive" },
  soon: { icon: CalendarClock, tile: "bg-ai-soft text-ai" },
};

/** One message from the assistant, the way it pops up in the panel or on the phone. */
export function Nudge({
  tone,
  kick,
  title,
  text,
  className,
}: {
  tone: NudgeTone;
  kick: string;
  title: string;
  text: string;
  className?: string;
}) {
  const { icon: Icon, tile } = NUDGE_TONE[tone];
  return (
    // A solid card under the glass sheen: these sit over screenshots, which
    // stay light in the dark theme, and see-through glass made them unreadable.
    <div className={cn("glass flex gap-3.5 rounded-[22px] bg-popover p-3.5 text-left shadow-raised sm:p-4", className)}>
      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-[12px]", tile)}>
        <Icon className="h-[18px] w-[18px]" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="kick !text-[10.5px]">{kick}</p>
        <p className="mt-1 text-[14.5px] font-medium leading-snug tracking-[-0.01em] text-foreground sm:text-[15px]">{title}</p>
        <p className="mt-1 text-pretty text-[13px] leading-snug text-ink-2">{text}</p>
      </div>
    </div>
  );
}

// ---- marketing calendar -----------------------------------------------------------

// "Today" in the picture is Friday 15 October; the axis runs 77 days to the
// end of December. Phases follow docs/roadmap-asystent.md section 3: big
// events start preparing at T-42, warm up at T-21, sell from T-10 and peak
// T-3..T0; medium ones T-28, T-14, T-10, T-5..T0.
const AXIS_DAYS = 77;
const MONTHS = [
  { label: "paź", at: 0 },
  { label: "lis", at: 17 },
  { label: "gru", at: 47 },
];

const PHASES = [
  { key: "prep", label: "Przygotowanie", fill: "bg-chart-4/75" },
  { key: "warm", label: "Rozgrzewka", fill: "bg-chart-5/85" },
  { key: "sell", label: "Start sprzedaży", fill: "bg-chart-2" },
  { key: "peak", label: "Szczyt", fill: "bg-chart-3" },
] as const;

/** Day offsets from "today": [prep, warm-up, selling, peak, event]. */
const UPCOMING: Array<{ name: string; date: string; inDays: string; days: [number, number, number, number, number]; note?: string; focus?: boolean }> = [
  { name: "Dzień Singla", date: "czw 11.11", inDays: "za 27 dni", days: [0, 13, 17, 22, 27] },
  { name: "Black Friday", date: "pt 26.11", inDays: "za 42 dni", days: [0, 21, 32, 39, 42], focus: true },
  { name: "Mikołajki", date: "pon 6.12", inDays: "za 52 dni", days: [24, 38, 42, 47, 52] },
  { name: "Święta", date: "pt 24.12", inDays: "za 70 dni", days: [28, 49, 60, 67, 70], note: "dostawa do 19.12" },
];

const pct = (day: number) => `${(day / AXIS_DAYS) * 100}%`;

const BF_PHASES = [
  { label: "Przygotowanie", what: "oferta, rabaty, kreacje", when: "od dziś", now: true },
  { label: "Rozgrzewka", what: "zasięg, wideo, remarketing", when: "od 5.11" },
  { label: "Start sprzedaży", what: "kampanie wychodzą z nauki", when: "od 16.11" },
  { label: "Szczyt", what: "bez dużych zmian w kampaniach", when: "23-26.11" },
];

const BF_TODO = ["Ustal ofertę i progi rabatów", "Zamów kreacje i wideo na rozgrzewkę"];

function PhaseBar({ days }: { days: [number, number, number, number, number] }) {
  return (
    <div className="relative h-2.5 rounded-full bg-chip">
      {PHASES.map((phase, i) => (
        <span
          key={phase.key}
          className={cn(
            "absolute inset-y-0",
            phase.fill,
            i === 0 && "rounded-l-full",
            i === PHASES.length - 1 && "rounded-r-full"
          )}
          style={{ left: pct(days[i]), width: pct(days[i + 1] - days[i]) }}
        />
      ))}
    </div>
  );
}

/** Kalendarz: Black Friday in detail beside the next 11 weeks on one axis. */
export function CalendarMock() {
  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kick">Kalendarz sprzedażowy</p>
          <p className="mt-1.5 text-[22px] font-light tracking-[-0.03em] text-foreground sm:text-[26px]">Co nadchodzi</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Chip>Branże: elektronika, prezenty</Chip>
          <Chip className="bg-foreground text-background">Dziś: pt 15.10</Chip>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        <PanelCard className="flex flex-col">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12.5px] text-ink-3">pt 26.11 · Black Week 22-29.11</p>
              <p className="mt-1 text-[21px] font-medium tracking-[-0.025em] text-foreground">Black Friday</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[30px] font-light leading-none tracking-[-0.04em] text-foreground">42</p>
              <p className="mt-1 text-[11.5px] text-ink-3">dni do szczytu</p>
            </div>
          </div>
          <ol className="mt-4 space-y-1">
            {BF_PHASES.map((p, i) => (
              <li
                key={p.label}
                className={cn("flex items-center gap-3 rounded-[14px] px-2.5 py-2", p.now && "bg-chart-4/15")}
              >
                <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", PHASES[i].fill)} />
                <span className="min-w-0 flex-1 text-[13px] leading-tight">
                  <span className="font-medium text-foreground">{p.label}</span>
                  <span className="hidden text-ink-3 sm:inline"> · {p.what}</span>
                </span>
                <span className={cn("shrink-0 text-[12.5px] tabular-nums", p.now ? "font-medium text-foreground" : "text-ink-2")}>
                  {p.when}
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-4 border-t border-line pt-4">
            <p className="text-[12.5px] font-medium text-foreground">Co zrobić teraz</p>
            <ul className="mt-2 space-y-2">
              {BF_TODO.map((t) => (
                <li key={t} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] text-ink-2">{t}</span>
                  <span className="flex gap-1">
                    <span className="inline-flex h-6 items-center rounded-full bg-foreground px-2.5 text-[11px] font-medium text-background">
                      Zrobione
                    </span>
                    <span className="inline-flex h-6 items-center rounded-full bg-chip px-2.5 text-[11px] font-medium text-ink-2">Pomiń</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-4 flex gap-2 rounded-[14px] bg-chip px-3 py-2.5 text-[12.5px] leading-snug text-ink-2">
            <History className="mt-px h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
            <span>
              Rok temu: Black Week <b className="font-medium text-foreground">+164%</b> sprzedaży wobec zwykłego tygodnia, najlepszy dzień pt
              27.11, CPC +31%.
            </span>
          </p>
        </PanelCard>

        <PanelCard className="flex flex-col">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-medium text-foreground">Następne 11 tygodni</p>
            <p className="text-[12px] text-ink-3">ukryte: 3 spoza Twoich branż</p>
          </div>
          <div className="relative mt-5 flex-1">
            <div className="relative h-4 text-[11px] text-ink-3">
              {MONTHS.map((m) => (
                <span key={m.label} className="absolute top-0 border-l border-line pl-1.5" style={{ left: pct(m.at) }}>
                  {m.label}
                </span>
              ))}
            </div>
            <ul className="mt-3 space-y-4">
              {UPCOMING.map((e) => (
                <li key={e.name} className={cn("rounded-[14px] px-2.5 py-2", e.focus ? "-mx-2.5 bg-chip" : "-mx-2.5")}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="text-[13.5px] font-medium text-foreground">
                      {e.name} <span className="font-normal text-ink-3">· {e.date}</span>
                    </span>
                    <span className="text-[12px] tabular-nums text-ink-2">
                      {e.note ? <span className="text-ink-3">{e.note} · </span> : null}
                      {e.inDays}
                    </span>
                  </div>
                  <div className="mt-2">
                    <PhaseBar days={e.days} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <ul className="mt-5 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line pt-4">
            {PHASES.map((p) => (
              <li key={p.key} className="flex items-center gap-1.5 text-[11.5px] text-ink-2">
                <span className={cn("h-2 w-2 rounded-full", p.fill)} />
                {p.label}
              </li>
            ))}
          </ul>
        </PanelCard>
      </div>
    </div>
  );
}

// ---- "Dlaczego spadło?" -------------------------------------------------------------

// Consistent on purpose: the same budget at a CPM 46% higher buys ~31%
// fewer clicks; with conversion steady that is the -34% in sales.
const EVIDENCE = [
  { label: "Koszt 1000 wyświetleń w Meta", usual: "18,40 zł", now: "26,90 zł", change: "+46%", bad: true },
  { label: "Kliknięcia z reklam", usual: "2 140", now: "1 470", change: "−31%", bad: true },
  { label: "Konwersja w sklepie", usual: "2,1%", now: "2,0%", change: "bez zmian", bad: false },
];

const RULED_OUT = ["Strona działa", "Koszyk działa", "Piksel liczy zakupy", "Budżety nie wyczerpane", "Kampanie aktywne"];

/** "Dlaczego spadło?": the likely cause, the numbers behind it and what was ruled out. */
export function WhyDropMock() {
  return (
    <div className="p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <p className="kick">Dlaczego spadło?</p>
        <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-negative-soft px-3 text-[13px] font-medium text-negative">
          −34%
        </span>
      </div>
      <p className="mt-2 text-pretty text-[17px] leading-snug tracking-[-0.015em] text-ink-2 sm:text-[19px]">
        Sprzedaż w ostatnich 3 dniach: <b className="font-medium text-foreground">41 200 zł</b>, zwykle ok.{" "}
        <b className="font-medium text-foreground">62 400 zł</b>
      </p>

      <div className="mt-5 rounded-[20px] border border-line bg-card p-4 shadow-card sm:p-5">
        <p className="text-[11.5px] font-medium uppercase tracking-[0.08em] text-positive">Najpewniej</p>
        <p className="mt-1.5 text-[17px] font-medium tracking-[-0.02em] text-foreground">Droższe wyświetlenia w Meta Ads</p>
        <p className="mt-1 text-pretty text-[13.5px] leading-snug text-ink-2">
          Za ten sam budżet reklamy dotarły do mniejszej liczby osób, więc było mniej kliknięć i wizyt.
        </p>
        <dl className="mt-4 divide-y divide-[var(--line)] border-t border-line">
          {EVIDENCE.map((row) => (
            <div key={row.label} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <dt className="min-w-0 flex-1 basis-40 text-[13px] text-ink-2">{row.label}</dt>
              <dd className="flex items-center gap-2.5 text-[13px] tabular-nums">
                <span className="text-ink-3">{row.usual}</span>
                <span className="text-ink-3">→</span>
                <span className="font-medium text-foreground">{row.now}</span>
                <span
                  className={cn(
                    "inline-flex h-6 min-w-[4.25rem] items-center justify-center rounded-full px-2 text-[11.5px] font-medium",
                    row.bad ? "bg-negative-soft text-negative" : "bg-chip text-ink-2"
                  )}
                >
                  {row.change}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="mt-3 rounded-[18px] bg-chip px-4 py-3">
        <p className="text-[11.5px] font-medium uppercase tracking-[0.08em] text-ink-3">Możliwe też</p>
        <p className="mt-1 text-pretty text-[13px] leading-snug text-ink-2">
          W „PL | Prospecting | Telewizory” częstotliwość wzrosła do 4,2, a klikalność spadła o 18%. Kreacja może być zmęczona.
        </p>
      </div>

      <div className="mt-4">
        <p className="text-[12px] text-ink-3">Sprawdzone i wykluczone</p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {RULED_OUT.map((r) => (
            <li key={r} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-chip px-2.5 text-[12px] text-ink-2">
              <Check className="h-3.5 w-3.5 text-positive" aria-hidden />
              {r}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ---- "Gdzie przepalamy budżet" --------------------------------------------------------

/**
 * One wasteful campaign and the move the panel suggests, within the
 * analyzer's limits (lib/budget-waste): 212 / 88 zł = 2,4x worse; 9 840 zł
 * over 30 days is ~328 zł a day, and a move takes at most a quarter of it.
 */
export function BudgetWasteMock() {
  return (
    <PanelCard>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[14px] font-medium text-foreground">Gdzie przepalamy budżet</p>
        <p className="text-[12px] text-ink-3">ostatnie 30 dni</p>
      </div>
      <div className="mt-3.5 rounded-[18px] bg-chip p-3.5">
        <p className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-3">
          <Chip className="bg-card">Meta Ads</Chip>
          Kampania
        </p>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-[15px] font-medium text-foreground">PL | Prospecting | Kuchnia</p>
          <span className="inline-flex h-6 items-center rounded-full bg-warning-soft px-2.5 text-[11.5px] font-medium text-warning">
            2,4× drożej
          </span>
        </div>
        <p className="mt-1 text-[12.5px] leading-snug text-ink-2">
          Wydała 9 840 zł. Konwersja po 212 zł, średnio na Meta 88 zł.
        </p>
      </div>
      <p className="mt-2.5 flex gap-2.5 rounded-[18px] bg-lime-soft px-3.5 py-3 text-[13px] leading-snug text-foreground">
        <ArrowRightLeft className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden />
        <span>
          Przenieś ok. <b className="font-semibold">80 zł dziennie</b> do kampanii „PL | Remarketing | Koszyk 14 dni”, tam konwersja kosztuje
          średnio 74 zł.
        </span>
      </p>
    </PanelCard>
  );
}

// ---- tracking audit ---------------------------------------------------------------

const AUDIT: Array<{ name: string; detail: string; state: "ok" | "warn" | "bad" }> = [
  { name: "Piksel Meta", detail: "liczy zakupy", state: "ok" },
  { name: "Conversions API", detail: "nie wysyła zdarzeń, Meta może nie widzieć ok. 18% zakupów", state: "warn" },
  { name: "Zakupy w GA4", detail: "zgodne ze sklepem w 96%", state: "ok" },
  { name: "Tryb zgody Google", detail: "nie wykryto, Google nie oszacuje konwersji osób bez zgody", state: "bad" },
];

const AUDIT_STATE = {
  ok: { icon: CircleCheck, tone: "text-positive" },
  warn: { icon: CircleAlert, tone: "text-warning" },
  bad: { icon: CircleX, tone: "text-negative" },
} as const;

/** Audyt mierzenia: four checks and how many conversions may be slipping away. */
export function TrackingAuditMock() {
  return (
    <PanelCard>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[14px] font-medium text-foreground">Audyt mierzenia</p>
        <p className="text-[12px] text-ink-3">2 z 4 w porządku</p>
      </div>
      <ul className="mt-3 divide-y divide-[var(--line)]">
        {AUDIT.map((row) => {
          const { icon: Icon, tone } = AUDIT_STATE[row.state];
          return (
            <li key={row.name} className="flex gap-2.5 py-2.5">
              <Icon className={cn("mt-px h-4 w-4 shrink-0", tone)} aria-hidden />
              <p className="min-w-0 text-[13px] leading-snug">
                <span className="font-medium text-foreground">{row.name}</span>
                <span className="text-ink-2">: {row.detail}</span>
              </p>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 rounded-[16px] bg-warning-soft px-3.5 py-2.5 text-[13px] font-medium text-warning">
        Może uciekać ok. 1 na 5 konwersji.
      </p>
    </PanelCard>
  );
}

// ---- anomaly alerts ---------------------------------------------------------------

/** The two newer alert kinds, as cards that sit over the alerts screenshot. */
export function AlertCardsMock({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-3", className)}>
      <Nudge
        tone="fatigue"
        kick="Wypalona kreacja · Meta Ads"
        title={"Czas na nową kreację w zestawie „Fani\u00a0sportu”"}
        text="Od 5 dni częstotliwość rośnie do 4,6, a klikalność spadła o 27%."
      />
      <Nudge
        tone="spike"
        kick="Skok kosztów · Google Ads"
        title="Kliknięcie o 52% droższe niż zwykle we wtorki i środy"
        text="Od 2 dni w „PL | Search | Telewizory 4K”. Kliknięć było podobnie, więc to nie sezon."
      />
    </div>
  );
}

// ---- client's own brand -------------------------------------------------------------

const SPARK = "0,30 12,26 24,28 36,20 48,23 60,15 72,18 84,10 96,13 108,6 120,9";

/** A panel card in one brand's tint: logo tile, nav with the brand pill, a number and its line. */
function BrandPanel({
  name,
  initial,
  tint,
  solid,
  stroke,
  className,
}: {
  name: string;
  initial: string;
  tint: string;
  solid: string;
  stroke: string;
  className?: string;
}) {
  return (
    <div className={cn("overflow-hidden rounded-[22px] border border-line bg-card shadow-raised", className)}>
      <div className={cn("p-4", tint)}>
        <div className="flex items-center gap-2">
          <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-[9px] text-[13px] font-semibold text-background", solid)}>
            {initial}
          </span>
          <span className="min-w-0 truncate text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">{name}</span>
          <span className="ml-auto flex shrink-0 gap-1 text-[11px]">
            <span className={cn("rounded-full px-2.5 py-1 font-medium text-background", solid)}>Przegląd</span>
            <span className="hidden rounded-full px-2 py-1 text-ink-2 min-[400px]:inline">Sprzedaż</span>
          </span>
        </div>
        <p className="mt-5 text-[11px] uppercase tracking-[0.12em] text-ink-3">Wczoraj</p>
        <div className="mt-1 flex items-end justify-between gap-3">
          <p className="text-[28px] font-light leading-none tracking-[-0.04em] text-foreground">
            85 588<span className="text-[16px] text-ink-2"> zł</span>
          </p>
          <svg viewBox="0 0 120 34" className={cn("h-9 w-28 shrink-0", stroke)} preserveAspectRatio="none">
            <polyline points={SPARK} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-card/70 px-2.5 py-1 text-[11.5px] text-ink-2">
          <span className={cn("h-1.5 w-1.5 rounded-full", solid)} />
          tyle, ile zwykle w czwartki
        </p>
      </div>
    </div>
  );
}

/** A brand plate peeking out behind the front panel: logo tile and brand pill only. */
function BrandPlate({ tint, solid, className }: { tint: string; solid: string; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-[22px] border border-line bg-card shadow-card", className)}>
      <div className={cn("flex h-24 items-start gap-2 p-4", tint)}>
        <span className={cn("h-7 w-7 shrink-0 rounded-[9px]", solid)} />
        <span className="mt-2 h-2.5 w-20 rounded-full bg-foreground/10" />
        <span className={cn("ml-auto h-6 w-16 rounded-full", solid)} />
      </div>
    </div>
  );
}

/** The same panel in three brands, stacked; the front one is "Twoja marka". */
export function BrandMock() {
  return (
    <div className="relative pt-14 sm:pt-20">
      <BrandPlate tint="bg-chart-4/20" solid="bg-chart-4/80" className="absolute inset-x-10 top-0 opacity-70 sm:inset-x-16" />
      <BrandPlate tint="bg-chart-3/20" solid="bg-chart-3/80" className="absolute inset-x-5 top-7 opacity-90 sm:inset-x-8 sm:top-10" />
      <div className="relative flex items-end gap-4">
        <BrandPanel
          name="Twoja marka"
          initial="T"
          tint="bg-chart-2/15"
          solid="bg-chart-2"
          stroke="text-chart-2"
          className="min-w-0 flex-1"
        />
        <div className="hidden shrink-0 flex-col items-center gap-1.5 pb-1 min-[460px]:flex">
          <span className="grid h-14 w-14 place-items-center rounded-[16px] bg-chart-2 text-[22px] font-semibold text-background shadow-raised">
            T
          </span>
          <span className="text-[11px] text-ink-3">ikona aplikacji</span>
        </div>
      </div>
    </div>
  );
}

// ---- connections ------------------------------------------------------------------

const CONNECTIONS = [
  { name: "Meta Ads", how: "token System User, bez daty ważności", mark: "M" },
  { name: "Google Ads", how: "konto serwisowe w Twoim MCC", mark: "G" },
  { name: "Google Analytics 4", how: "konto serwisowe", mark: "A" },
  { name: "Sklep", how: "API albo plik CSV", mark: "S" },
];

/** Połączenia: every source joined for good, last refresh a few minutes ago. */
export function ConnectionsMock() {
  return (
    <PanelCard>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[14px] font-medium text-foreground">Połączenia</p>
        <p className="text-[12px] text-ink-3">odświeżone 12 min temu</p>
      </div>
      <ul className="mt-3 divide-y divide-[var(--line)]">
        {CONNECTIONS.map((c) => (
          <li key={c.name} className="flex items-center gap-3 py-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-chip text-[12px] font-semibold text-foreground">
              {c.mark}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium leading-tight text-foreground">{c.name}</span>
              <span className="block truncate text-[12px] text-ink-3">{c.how}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-positive">
              <Ping tone="lime" still />
              <span className="hidden min-[420px]:inline">na stałe</span>
            </span>
          </li>
        ))}
      </ul>
    </PanelCard>
  );
}

// ---- "Jak to działa" step pictures --------------------------------------------------

/** Step 1: the sources, each ticked. */
export function StepConnectMock() {
  return (
    <ul className="grid grid-cols-2 gap-1.5">
      {["Meta Ads", "Google Ads", "Analytics", "Sklep"].map((s) => (
        <li key={s} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-[12.5px] font-medium text-foreground">
          <Check className="h-3.5 w-3.5 text-positive" aria-hidden />
          {s}
        </li>
      ))}
    </ul>
  );
}

/** Step 2: the usual band of a metric and the one day that falls out of it. */
export function StepBaselineMock() {
  return (
    <div className="relative">
      <svg viewBox="0 0 240 80" className="h-20 w-full" preserveAspectRatio="none">
        <path d="M0,22 C40,18 70,26 110,20 C150,14 190,24 240,18 L240,50 C190,56 150,46 110,52 C70,58 40,50 0,54 Z" className="fill-lime/30" />
        <polyline
          points="0,38 24,35 48,40 72,33 96,37 120,34 144,39 168,36 192,70 216,40 240,35"
          fill="none"
          strokeWidth="2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          className="stroke-foreground/70"
        />
      </svg>
      <span className="absolute left-[80%] top-[87.5%] h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-negative ring-4 ring-negative-soft" />
      <span className="absolute left-1 top-0 text-[11px] text-ink-3">zwykle</span>
    </div>
  );
}

/** Step 3: the morning message. */
export function StepNudgeMock() {
  return (
    <div className="flex items-start gap-2.5 rounded-[16px] border border-line bg-card p-3 shadow-card">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-anchor text-anchor-foreground">
        <span className="h-2 w-2 rounded-full bg-anchor-dot" />
      </span>
      <div className="min-w-0">
        <p className="flex items-baseline justify-between gap-2 text-[12.5px] font-medium text-foreground">
          Kaleido <span className="font-normal text-ink-3">8:00</span>
        </p>
        <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2">Dzień dobry. 2 sprawy na dziś i&nbsp;przypomnienie: za 6&nbsp;tygodni Black&nbsp;Friday.</p>
      </div>
    </div>
  );
}

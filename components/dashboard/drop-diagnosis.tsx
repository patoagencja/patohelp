import { ChevronDown, ScanSearch } from "lucide-react";

import type { DropCause, DropDiagnosis } from "@/lib/diagnose/drop";
import { cn } from "@/lib/utils";

// "Dlaczego spadło?" (lib/diagnose/drop.ts): one calm card that appears only
// when the key result dropped. Przegląd shows it as a compact strip in the
// shape of the page's other notices (the recap strip, the alert line, the
// health notice: chip surface, 22px radius, one 32px round icon); Dziś puts it at the
// top of "Na co uważać" in the shape of the alert rows. Server component:
// the details open with a native <details>, no client JS. `lang` is for the
// public demo's English (the diagnosis itself comes translated).

type Lang = "pl" | "en";

const WORDS = {
  pl: {
    likely: "Najpewniej",
    also: "Możliwe też: ",
    addedUp: "Złożyły się: ",
    checkedToo: "Sprawdziliśmy też: ",
    checked: "Sprawdziliśmy: ",
    details: "Szczegóły",
    fewer: "Mniej szczegółów",
    doing: "Co robimy: ",
    unchecked: "Nie sprawdziliśmy: ",
    title: "Dlaczego spadło?",
  },
  en: {
    likely: "Most likely",
    also: "Also possible: ",
    addedUp: "What added up: ",
    checkedToo: "We also checked: ",
    checked: "We checked: ",
    details: "Details",
    fewer: "Fewer details",
    doing: "What we're doing: ",
    unchecked: "Not checked: ",
    title: "Why did it drop?",
  },
} as const;

/** "Najpewniej" in front of the leading cause. */
function LikelyTag({ lang }: { lang: Lang }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-card px-2.5 text-[11.5px] font-semibold tracking-[0.01em] text-foreground shadow-sm dark:bg-chip dark:shadow-none">
      {WORDS[lang].likely}
    </span>
  );
}

/** The leading cause, or the honest "no single cause" sentence. */
function Verdict({ d, compact, lang }: { d: DropDiagnosis; compact: boolean; lang: Lang }) {
  if (d.likely) {
    return (
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <LikelyTag lang={lang} />
          <span className={cn("font-medium leading-snug text-foreground", compact ? "text-[15px]" : "text-[15px] sm:text-base")}>
            {d.likely.title}
          </span>
        </p>
        <p className={cn("mt-1.5 text-pretty leading-relaxed text-ink-2", compact ? "text-[13.5px]" : "text-sm")}>
          {d.likely.evidence}
        </p>
      </div>
    );
  }
  return (
    <p className={cn("text-pretty leading-relaxed text-ink-2", compact ? "text-[13.5px]" : "text-sm")}>{d.unclear}</p>
  );
}

/** "Możliwe też: ..." (or the parts that added up, when no single cause leads). */
function AlsoLine({ d, causes, lang }: { d: DropDiagnosis; causes: DropCause[]; lang: Lang }) {
  if (causes.length === 0) return null;
  return (
    <p className="text-[13px] leading-relaxed text-ink-3">
      <span className="font-medium text-ink-2">{d.likely ? WORDS[lang].also : WORDS[lang].addedUp}</span>
      {causes.map((c) => c.short).join(" · ")}
    </p>
  );
}

/** What was checked and came out normal, as one quiet line. */
function RuledOut({ items, also, lang }: { items: string[]; also: boolean; lang: Lang }) {
  if (items.length === 0) return null;
  return (
    <p className="text-[13px] leading-relaxed text-ink-3">
      <span className="font-medium text-ink-2">{also ? WORDS[lang].checkedToo : WORDS[lang].checked}</span>
      {items.join(" · ")}
    </p>
  );
}

/**
 * Everything behind "Szczegóły": what we do, each possible cause in full,
 * what was ruled out and what we couldn't check. `numbers`: repeat the
 * key's figures (when the card above didn't show them).
 */
function Details({ d, numbers, lang }: { d: DropDiagnosis; numbers: boolean; lang: Lang }) {
  const causes = d.also;
  const w = WORDS[lang];
  return (
    <details className="group">
      <summary className="-ml-2 inline-flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-full px-2 text-[13px] font-medium text-ink-2 transition-colors duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">{w.details}</span>
        <span className="hidden group-open:inline">{w.fewer}</span>
        <ChevronDown
          aria-hidden
          className="h-3.5 w-3.5 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="mt-1.5 space-y-3 rounded-[18px] bg-card/70 px-4 py-3.5 text-[13.5px] leading-relaxed text-ink-2 animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none dark:bg-chip sm:px-5">
        {numbers ? <p className="text-ink-3 tabular-nums">{d.numbers}.</p> : null}
        {d.likely ? (
          <p>
            <span className="font-medium text-foreground">{w.doing}</span>
            {d.likely.action}
          </p>
        ) : null}
        {causes.length > 0 ? (
          <ul className="space-y-2">
            {causes.map((c) => (
              <li key={c.id}>
                <span className="font-medium text-foreground">{c.title}.</span> {c.evidence}
              </li>
            ))}
          </ul>
        ) : null}
        {d.likely ? <RuledOut items={d.ruledOut} also lang={lang} /> : null}
        {d.unchecked.length > 0 ? (
          <p className="text-[13px] text-ink-3">
            <span className="font-medium text-ink-2">{w.unchecked}</span>
            {d.unchecked.join(" · ")}
          </p>
        ) : null}
        <p className="text-[12.5px] text-ink-3">{d.method}</p>
      </div>
    </details>
  );
}

/**
 * Przegląd: the compact strip between the hero and the tiles. Hidden in
 * print and presentation mode - it is about yesterday, not the period.
 */
export function DropDiagnosisCard({
  diagnosis: d,
  className,
  lang = "pl",
}: {
  diagnosis: DropDiagnosis;
  className?: string;
  lang?: Lang;
}) {
  return (
    <section
      aria-labelledby="dlaczego-spadlo"
      data-present-hide
      data-print-hide
      className={cn("rounded-[22px] bg-chip animate-rise [--d:.55s]", className)}
    >
      <div className="flex items-start gap-3 py-2 pl-2.5 pr-4 sm:pr-6">
        <span
          aria-hidden
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-card text-warning shadow-card"
        >
          <ScanSearch className="h-4 w-4" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1 py-1">
          <div className="grid gap-x-10 gap-y-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
            <div className="min-w-0">
              <h2 id="dlaczego-spadlo" className="text-[12.5px] font-semibold text-ink-2">
                {WORDS[lang].title}
              </h2>
              <p className="mt-1 text-balance text-base font-medium leading-snug tracking-[-0.01em] text-foreground sm:text-[17px]">
                {d.headline}.
              </p>
              <p className="mt-1 text-[13px] text-ink-3 tabular-nums">{d.numbers}</p>
            </div>
            {/* Details open under the verdict: a readable measure at 1440. */}
            <div className="min-w-0 space-y-2">
              <Verdict d={d} compact={false} lang={lang} />
              <AlsoLine d={d} causes={d.also} lang={lang} />
              {!d.likely ? <RuledOut items={d.ruledOut} also={d.also.length > 0} lang={lang} /> : null}
              <Details d={d} numbers={false} lang={lang} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Dziś: a row of "Na co uważać", shaped like the alert rows around it.
 * `restate` = false when the morning brief right above already says how
 * much yesterday fell (same figure, its own weekday average): the row then
 * goes straight to why, instead of a second, slightly different percentage.
 */
export function DropDiagnosisRow({
  diagnosis: d,
  restate = true,
  lang = "pl",
}: {
  diagnosis: DropDiagnosis;
  restate?: boolean;
  lang?: Lang;
}) {
  return (
    <div className="flex items-start gap-3 rounded-[22px] bg-chip p-3.5 sm:p-4">
      <span
        aria-hidden
        className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-warning-soft text-warning"
      >
        <ScanSearch className="h-[18px] w-[18px]" strokeWidth={2.2} />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-[12.5px] font-semibold text-warning">{WORDS[lang].title}</p>
          {restate ? <p className="break-words text-[15px] font-medium leading-snug">{d.headline}.</p> : null}
        </div>
        <Verdict d={d} compact lang={lang} />
        <AlsoLine d={d} causes={d.also} lang={lang} />
        {!d.likely ? <RuledOut items={d.ruledOut} also={d.also.length > 0} lang={lang} /> : null}
        <Details d={d} numbers lang={lang} />
      </div>
    </div>
  );
}

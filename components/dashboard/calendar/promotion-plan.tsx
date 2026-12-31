import { ChevronDown, ListChecks } from "lucide-react";

import { dayLabel, rangeLabel, type Occurrence } from "@/lib/calendar/events";
import { promotionPlan, stepStates, type PlanStep, type StepState } from "@/lib/calendar/plan";
import { cn } from "@/lib/utils";

/** "do 4 maja", "do ok. 23 maja", "12-15 maja". */
function whenLabel(step: PlanStep, today: string): string {
  if (step.kind === "window") return rangeLabel(step.from, step.to, today);
  return `do ${step.approximate ? "ok. " : ""}${dayLabel(step.to)}`;
}

function stepsWord(n: number): string {
  const d = n % 10;
  const h = n % 100;
  if (n === 1) return "krok";
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? "kroki" : "kroków";
}

const STATE_WORD: Record<StepState, string> = {
  past: "termin minął",
  now: "teraz",
  next: "następny",
  later: "później",
};

function Marker({ state }: { state: StepState }) {
  return (
    <span aria-hidden className="mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center">
      <span
        className={cn(
          "block rounded-full",
          state === "now" && "h-[18px] w-[18px] bg-lime ring-4 ring-lime/25",
          state === "next" && "h-3.5 w-3.5 border-2 border-foreground/70",
          state === "later" && "h-3.5 w-3.5 border-2 border-foreground/25",
          state === "past" && "h-2 w-2 bg-foreground/25"
        )}
      />
    </span>
  );
}

/**
 * "Plan promocji krok po kroku" under an occasion's card: the checklist
 * from lib/calendar/plan with each step's dates and where it stands today.
 * Native <details> (no client JS), open when the page was opened for this
 * occasion (?plan=, from a Dziś reminder or the Monday e-mail) and always
 * on paper.
 */
export function PromotionPlan({
  occ,
  today,
  shop,
  open = false,
}: {
  occ: Occurrence;
  today: string;
  /** Shops: the full plan; everyone else the shorter lead variant. */
  shop: boolean;
  open?: boolean;
}) {
  const steps = promotionPlan(occ, { shop });
  if (steps.length === 0) return null;
  const states = stepStates(steps, today);
  const nowIdx = states.indexOf("now");
  const nextIdx = states.indexOf("next");
  const status =
    nowIdx >= 0
      ? `teraz: ${steps[nowIdx].title}`
      : nextIdx >= 0
        ? `następny: ${steps[nextIdx].title}, od ${dayLabel(steps[nextIdx].from)}`
        : "wszystkie terminy za nami";

  return (
    // The wrapper takes the card's spare height, so every card's plan line
    // sits at its bottom and a row of cards lines up.
    <div className="mt-auto pt-4">
      <details data-print-open open={open || undefined} className="group/plan border-t border-line pt-2">
        <summary className="-mx-1.5 flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-[16px] px-1.5 py-1.5 transition-colors hover:bg-chip focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-chip text-foreground">
            <ListChecks className="h-[18px] w-[18px]" strokeWidth={2.1} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium leading-snug">Plan promocji krok po kroku</span>
            <span className="mt-0.5 block truncate text-[13px] text-ink-3" title={status}>
              {steps.length} {stepsWord(steps.length)} · {status}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className="h-4 w-4 shrink-0 text-ink-3 transition-transform duration-200 group-open/plan:rotate-180 motion-reduce:transition-none"
          />
        </summary>

        <ol className="mt-3 space-y-0.5" aria-label={`Plan promocji: ${occ.name}`}>
          {steps.map((s, i) => {
            const state = states[i];
            const past = state === "past";
            return (
              <li
                key={s.id}
                className={cn("flex gap-3 rounded-[14px] px-1.5 py-2.5", state === "now" && "bg-chip")}
              >
                <Marker state={state} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className={cn("text-[14.5px] font-medium leading-snug", past ? "text-muted-foreground" : "text-foreground")}>
                      {s.title}
                      <span className="sr-only"> ({STATE_WORD[state]})</span>
                    </p>
                    <p
                      className={cn(
                        "shrink-0 text-[12.5px] tabular-nums",
                        state === "now" ? "font-medium text-foreground" : "text-ink-3"
                      )}
                    >
                      {whenLabel(s, today)}
                    </p>
                  </div>
                  <p className="mt-0.5 text-pretty text-[13px] leading-relaxed text-ink-3">
                    {s.detail}
                    {s.covers ? (
                      <>
                        {" "}
                        <span className="text-ink-2">
                          Na dni: <span className="whitespace-nowrap">{rangeLabel(s.covers.start, s.covers.end, today)}</span>.
                        </span>
                      </>
                    ) : null}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
        {occ.approximate ? (
          <p className="mt-2 px-1.5 text-[12.5px] leading-relaxed text-ink-3">
            Termin wydarzenia jest przybliżony, więc daty kroków też.
          </p>
        ) : null}
      </details>
    </div>
  );
}

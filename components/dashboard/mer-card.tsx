import { Suspense } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown } from "lucide-react";

import { InfoTip } from "@/components/dashboard/info-tip";
import {
  buildMerView,
  type ClaimPlatform,
  type ClaimsView,
  type MerInput,
  type MerView,
  type PlatformClaims,
} from "@/lib/ecom/mer";
import { cn } from "@/lib/utils";

// MER and "Co mówią platformy, a co sklep" (lib/ecom/mer.ts) under a shop's
// KPI tiles. Server component: the details open with a native <details>, no
// client JS beyond the ⓘ. Shops only - the page never renders it for
// engagement clients, and buildMerView returns null for them anyway.

const MER_EXPLAIN =
  "MER to cała sprzedaż sklepu podzielona przez wszystkie wydatki na reklamy (Meta, Google, TikTok). Ta sama liczba co w kafelku „Zwrot z reklam”. Nie zależy od tego, które zamówienia Meta czy Google uznają za swoje, dlatego po niej oceniamy budżet.";

// Delta colour = the judgement, as on the tiles.
const TONE_TEXT = { good: "text-positive", bad: "text-negative", flat: "text-ink-2" } as const;

// Meta the page's lime, Google slate ink - the spend split's colours.
const SEGMENT: Record<ClaimPlatform, string> = { meta: "bg-lime", google: "bg-ink-2" };

/**
 * The platforms' claims as one stacked bar against the shop's own total (the
 * marker = 100%). Whatever sticks out past the marker is hatched: orders
 * counted more than once. Decorative - the numbers are printed next to it.
 */
function ClaimsBar({ c }: { c: ClaimsView }) {
  const scale = Math.max(c.total, 1);
  const marker = 100 / scale;
  // At the track's end the line stays inside its rounded edge.
  const markerLeft = marker >= 99.5 ? "calc(100% - 3px)" : `${marker}%`;
  const over = c.total > 1;
  // Label beside the marker, on whichever side has room.
  const labelRight = marker < 55;
  return (
    <div aria-hidden className="mt-4">
      <div className="relative h-5 text-[11.5px] font-medium text-ink-2">
        <span
          className={cn("absolute top-0 whitespace-nowrap", labelRight ? "pl-2" : "-translate-x-full pr-2")}
          style={{ left: `${marker}%` }}
        >
          Sklep: 100%
        </span>
      </div>
      <div className="relative">
        <div className="flex h-3.5 w-full gap-[2px] overflow-hidden rounded-full bg-chip">
          {c.platforms.map((p) => (
            <span
              key={p.key}
              className={cn("h-full shrink-0 first:rounded-l-full last:rounded-r-full", SEGMENT[p.key])}
              style={{ width: `${(p.share / scale) * 100}%` }}
            />
          ))}
        </div>
        {over ? (
          <span
            className="bg-stripes absolute inset-y-0 rounded-r-full"
            style={{ left: `${marker}%`, right: `${100 - (c.total / scale) * 100}%` }}
          />
        ) : null}
        <span
          className={cn("absolute -bottom-1 -top-1.5 w-[2px] rounded-full bg-foreground", marker < 99.5 && "-translate-x-1/2")}
          style={{ left: markerLeft }}
        />
      </div>
    </div>
  );
}

function ClaimsBlock({ c }: { c: ClaimsView }) {
  return (
    <div className="min-w-0 border-t border-line pt-5 lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0">
      <h3 className="kick">Co mówią platformy, a co sklep</h3>
      <p className="mt-3 text-pretty text-[15px] font-medium leading-snug text-foreground sm:text-base">{c.headline}</p>
      <ClaimsBar c={c} />
      <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-2">
        {c.platforms.map((p) => (
          <li key={p.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={cn("h-2 w-2 rounded-full", SEGMENT[p.key])} />
            <span>
              {p.label} <span className="font-semibold tabular-nums text-foreground">{p.pctText}</span>
              <span className="text-ink-3 tabular-nums"> · {p.claimedText}</span>
            </span>
          </li>
        ))}
      </ul>
      {c.caveats.map((n) => (
        <p key={n} className="mt-2 text-pretty text-[13px] leading-relaxed text-ink-3">
          {n}
        </p>
      ))}
      <p className="mt-3 text-pretty text-[13.5px] leading-relaxed text-ink-2">{c.explain}</p>
      <details className="group mt-1">
        <summary className="-ml-2 inline-flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-full px-2 text-[13px] font-medium text-ink-2 transition-colors duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">Jak to liczymy</span>
          <span className="hidden group-open:inline">Zwiń</span>
          <ChevronDown
            aria-hidden
            className="h-3.5 w-3.5 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="mt-1.5 space-y-2.5 rounded-[18px] bg-chip px-4 py-3.5 text-[13.5px] leading-relaxed text-ink-2 animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none sm:px-5">
          <p>{c.decisionMore}</p>
          {c.roasLine ? <p className="tabular-nums">{c.roasLine}</p> : null}
          {c.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
          <p className="text-[12.5px] text-ink-3">{c.method}</p>
        </div>
      </details>
    </div>
  );
}

function MerBlock({ view }: { view: MerView }) {
  const ch = view.change;
  const decision = view.claims?.decision;
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1">
        <h2 id="mer-heading" className="kick">
          MER · sprzedaż z 1 zł reklam
        </h2>
        <InfoTip label="MER" text={MER_EXPLAIN} className="shrink-0" />
      </div>
      <p className="mt-3 text-balance text-[1.25rem] leading-[1.3] tracking-[-0.025em] text-ink-3 sm:text-[1.375rem]">
        {view.lead}{" "}
        <span className="whitespace-nowrap font-medium tabular-nums text-foreground">{view.merText}</span> {view.tail}
      </p>
      {ch ? (
        <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13.5px]">
          <span className={cn("inline-flex items-center gap-1 font-semibold tabular-nums", TONE_TEXT[ch.tone])}>
            {ch.tone === "good" ? <ArrowUpRight aria-hidden className="h-[13px] w-[13px]" strokeWidth={2.4} /> : null}
            {ch.tone === "bad" ? <ArrowDownRight aria-hidden className="h-[13px] w-[13px]" strokeWidth={2.4} /> : null}
            {ch.text}
          </span>
          {view.previousText ? <span className="tabular-nums text-ink-3">({view.previousText})</span> : null}
        </p>
      ) : null}
      <p className="mt-2 text-[13px] leading-relaxed text-ink-3 tabular-nums">{view.formula}</p>
      {view.why ? <p className="mt-2 text-pretty text-[13px] leading-relaxed text-ink-2">{view.why}</p> : null}
      {view.claimsNote ? <p className="mt-2 text-pretty text-[13px] leading-relaxed text-ink-3">{view.claimsNote}</p> : null}
      {/* The rule sits with MER (what we judge by); the evidence is beside it. */}
      {decision ? (
        <p className="mt-4 text-pretty rounded-[18px] bg-chip px-4 py-3 text-[13.5px] leading-relaxed text-ink-2">
          <span className="font-medium text-foreground">Co z tym robimy: </span>
          {decision}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The card for one view. Sits in the KPI tiles' `afterTiles` slot, after the
 * goal tiles when there are any (first:mt-0 drops the gap when it's alone).
 * Hidden while presenting: the metrics slide keeps its old shape.
 */
export function MerCard({ view, className }: { view: MerView; className?: string }) {
  const c = view.claims;
  return (
    <section
      aria-labelledby="mer-heading"
      data-present-hide
      className={cn("glass mt-4 rounded-tile p-5 animate-rise [--d:.6s] first:mt-0 sm:p-6", className)}
    >
      <div className={cn("grid gap-x-10 gap-y-5", c && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]")}>
        <MerBlock view={view} />
        {c ? <ClaimsBlock c={c} /> : null}
      </div>
    </section>
  );
}

async function LiveMerCard({ input, claims }: { input: MerInput; claims: Promise<PlatformClaims | null> }) {
  // A failed read just leaves the comparison out: MER stands on its own.
  const loaded = await claims.catch(() => null);
  const view = buildMerView({ ...input, claims: loaded });
  return view ? <MerCard view={view} /> : null;
}

/**
 * MER straight away from the numbers the page already has; the platforms'
 * claims stream into the same card when `claims` is given.
 */
export function MerSection({
  input,
  claims,
}: {
  input: MerInput;
  claims: Promise<PlatformClaims | null> | null;
}) {
  const view = buildMerView(input);
  if (!view) return null;
  if (!claims) return <MerCard view={view} />;
  return (
    <Suspense fallback={<MerCard view={view} />}>
      <LiveMerCard input={input} claims={claims} />
    </Suspense>
  );
}

"use client";

import { Fragment, useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, History, Trophy } from "lucide-react";

import {
  dismissVisitRecap,
  recordOverviewVisit,
} from "@/app/(dashboard)/[clientSlug]/visit-actions";
import { cn } from "@/lib/utils";
import type { Recap } from "@/lib/visits/recap";

/**
 * " · " between the items. The space before is non-breaking so a wrapped
 * line ends on the dot instead of starting with one; the space after is
 * where the line may wrap (the items themselves don't).
 */
const Dot = () => (
  <>
    {"\u00a0"}
    <span aria-hidden className="text-ink-3">
      ·
    </span>{" "}
  </>
);

const WORDS = {
  pl: {
    region: "Co nowego od Twojej ostatniej wizyty",
    since: "Od Twojej wizyty",
    record: "Nowy rekord: ",
    details: "Zobacz szczegóły",
    ok: "OK, ukryj podsumowanie do następnej przerwy w wizytach",
    /** After the new alerts: the same total as the status pill below. */
    of: (n: number) => `z ${n} do sprawdzenia`,
  },
  en: {
    region: "What's new since your last visit",
    since: "Since your visit",
    record: "New record: ",
    details: "See details",
    ok: "OK, hide the summary until the next gap between visits",
    of: (n: number) => `of ${n} to check`,
  },
} as const;

/**
 * "Co nowego od Twojej ostatniej wizyty": one friendly line above the hero,
 * not a banner - a soft chip row with what happened since the user was last
 * here, "Zobacz szczegóły" and "OK". Hidden while presenting and in print.
 * The public demo passes `remember={false}` (no visit log: "OK" only hides
 * the strip), its own `detailsHref` and, for English, `lang`.
 */
export function SinceLastVisitStrip({
  recap,
  clientSlug,
  alertIds,
  remember = true,
  detailsHref,
  lang = "pl",
}: {
  recap: Recap;
  clientSlug: string;
  /** Attention alerts now (stored on "OK"); null = unknown. */
  alertIds: string[] | null;
  /** false: "OK" hides the strip in this page only and saves nothing. */
  remember?: boolean;
  /** Where "Zobacz szczegóły" goes instead of Alerty / Przegląd over the window. */
  detailsHref?: string;
  lang?: "pl" | "en";
}) {
  const [hidden, setHidden] = useState(false);
  const [, startTransition] = useTransition();
  if (hidden) return null;

  const w = WORDS[lang];
  const href =
    detailsHref ??
    (recap.target === "alerts"
      ? `/${clientSlug}/alerty`
      : `/${clientSlug}?from=${recap.from}&to=${recap.to}`);

  const parts: ReactNode[] = recap.facts.map((f) => (
    <span key={f.label} className="whitespace-nowrap">
      <span className="font-medium tabular-nums text-foreground">{f.value}</span> {f.label}
    </span>
  ));
  if (recap.alerts.length > 0) {
    // Each note keeps together; a long "5 nowych alertów (z 7 do
    // sprawdzenia), 1 zamknięty" may wrap between them on a phone.
    parts.push(
      <span key="alerts">
        {recap.alerts.map((a, i) => (
          <Fragment key={a.text}>
            {i > 0 ? ", " : null}
            <span className="whitespace-nowrap">
              <span className={cn("font-medium", a.tone === "bad" ? "text-negative" : "text-positive")}>{a.text}</span>
            </span>
            {a.of ? <span className="whitespace-nowrap"> ({w.of(a.of)})</span> : null}
          </Fragment>
        ))}
      </span>
    );
  }
  if (recap.record) {
    // Last, and cut short on wide screens: a long milestone headline must
    // not turn the line into a paragraph (the full text is in the title).
    // The trophy stays on the line of the headline's first word.
    const [first, ...rest] = recap.record.title.split(" ");
    parts.push(
      <span
        key="record"
        title={recap.record.title}
        className="text-foreground md:inline-block md:max-w-[19rem] md:truncate md:align-bottom"
      >
        <span className="sr-only">{w.record}</span>
        <span className="whitespace-nowrap">
          <Trophy aria-hidden className="mr-1 inline h-3.5 w-3.5 -translate-y-px text-ink-3" />
          {first}
        </span>
        {rest.length > 0 ? ` ${rest.join(" ")}` : null}
        {recap.record.more > 0 ? <span className="text-ink-3"> (+{recap.record.more})</span> : null}
      </span>
    );
  }

  return (
    <section
      aria-label={w.region}
      data-present-hide
      // The page's space-y owns sibling margins; "!" pulls the hero a little
      // closer so the line reads as its lead-in, not a separate block.
      className="!-mb-2 flex w-fit max-w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-[22px] bg-chip py-2 pl-2.5 pr-2 text-sm animate-rise print:hidden md:!-mb-4"
    >
      <div className="flex min-w-0 flex-[1_1_18rem] items-start gap-3">
        <span
          aria-hidden
          className="mt-px flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card text-foreground shadow-card"
        >
          <History className="h-4 w-4" />
        </span>
        <p className="min-w-0 self-center leading-relaxed text-ink-3">
          <span className="font-medium text-foreground">
            {w.since} {recap.when}:
          </span>{" "}
          {parts.map((p, i) => (
            <Fragment key={i}>
              {i > 0 ? <Dot /> : null}
              {p}
            </Fragment>
          ))}
        </p>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Link
          href={href}
          className="group inline-flex h-10 items-center gap-1.5 rounded-full px-3 font-medium text-foreground transition-colors hover:bg-[var(--chip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
        >
          {w.details}
          <ArrowRight aria-hidden className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </Link>
        <button
          type="button"
          aria-label={w.ok}
          onClick={() => {
            setHidden(true);
            if (!remember) return;
            startTransition(() => {
              void dismissVisitRecap(clientSlug, alertIds);
            });
          }}
          className="inline-flex h-10 min-w-[3.25rem] items-center justify-center rounded-full bg-card px-4 font-medium text-foreground shadow-sm transition-colors hover:bg-anchor hover:text-anchor-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
        >
          OK
        </button>
      </div>
    </section>
  );
}

/**
 * Saves the visit once the page has settled (idle, or a moment after
 * paint), so the write never competes with the page itself. Renders nothing.
 */
export function VisitRecorder({ clientSlug, alertIds }: { clientSlug: string; alertIds: string[] | null }) {
  const key = alertIds ? alertIds.join("\n") : null;
  useEffect(() => {
    const ids = key === null ? null : key ? key.split("\n") : [];
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      void recordOverviewVisit(clientSlug, ids).catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(run, { timeout: 4000 });
      return () => {
        done = true;
        window.cancelIdleCallback(handle);
      };
    }
    const timer = window.setTimeout(run, 1500);
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, [clientSlug, key]);
  return null;
}

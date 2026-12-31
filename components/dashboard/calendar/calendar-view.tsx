import { Suspense } from "react";
import Link from "next/link";
import { CalendarDays, ExternalLink, Truck } from "lucide-react";

import { CustomEventEditButton, CustomEventsHeaderAction } from "@/components/dashboard/calendar/custom-events";
import { PromotionPlan } from "@/components/dashboard/calendar/promotion-plan";
import { EmptyState } from "@/components/dashboard/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import type { CustomEvent } from "@/lib/calendar/custom";
import {
  BRANCHES,
  MONTHS,
  countdown,
  dayLabel,
  daysBetween,
  inDays,
  rangeLabel,
  weekdayLabel,
  type Branch,
  type Countdown,
  type EventSize,
  type Occurrence,
} from "@/lib/calendar/events";
import type { YearAgo } from "@/lib/calendar/year-ago";
import { occasionKey } from "@/lib/calendar/plan";
import { cn } from "@/lib/utils";

import { YearAgoLine } from "./year-ago-line";

/** Beyond this, an occasion gets one line instead of a card. */
export const DETAIL_DAYS = 90;

/**
 * Two columns of cards, rows aligned (each card's plan line at its bottom)
 * - until a plan is open: then every card keeps its own height, so the
 * neighbour of a long checklist doesn't stretch into an empty panel.
 * grid-cols-1 (= minmax(0,1fr)) + min-w-0: the plan line's one-line
 * summary is truncated, and an auto track would grow to its full length
 * and push the cards past a phone screen.
 */
const CARD_GRID = "grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0 [&:has(details[open])]:items-start";

/** The small labels on a card (size, "Własne", "Do potwierdzenia"): the panel's sentence-case chip. */
const TAG = "inline-flex h-6 items-center rounded-full px-2.5 text-[11.5px] font-medium";

const SIZE_LABEL: Record<EventSize, string> = {
  duze: "Duża okazja",
  srednie: "Średnia okazja",
  male: "Mała okazja",
};

/** The client's own events and, for the agency, how to manage them. */
export type CalendarCustom = {
  /** By occurrence id (customByOccurrenceId). */
  byId: Record<string, CustomEvent>;
  /** Agency only: add / edit / delete. Null for clients (read-only). */
  manage: { clientSlug: string; state: "ok" | "missing" | "failed" } | null;
};

/**
 * The marketing calendar: what is coming in the next 12 months, which
 * phase we are in and when the next one starts. Plain links for the branch
 * filter, so the page needs no client JavaScript.
 */
export function CalendarView({
  base,
  today,
  events,
  picked,
  showDelivery,
  yearAgo = {},
  custom,
  openPlan = null,
}: {
  base: string;
  today: string;
  events: Occurrence[];
  picked: Branch[];
  /** Shops only: the last delivery day matters when you ship goods (and the full promotion plan). */
  showDelivery: boolean;
  /**
   * Last year's edition per `${id}-${day}` (lib/calendar/year-ago). A
   * promise streams each card's line in on its own (the page doesn't wait
   * for it, and the calendar isn't sent twice).
   */
  yearAgo?: YearAgoSource;
  /** The client's own events (step 4); absent = built-in occasions only. */
  custom?: CalendarCustom;
  /** The occasion whose plan opens (?plan=, lib/calendar/plan occasionKey). */
  openPlan?: string | null;
}) {
  const withState = events.map((occ) => ({ occ, cd: countdown(occ, today) }));
  // "Now": occasions running or already in one of their phases.
  const now = withState.filter(({ cd }) => cd.state !== "wkrotce");
  const later = withState.filter(({ cd }) => cd.state === "wkrotce");
  // Full cards for the next quarter; further out a single line each, so the
  // page stays calm (nothing to do about August in January).
  const soon = later.filter(({ cd }) => cd.state === "wkrotce" && cd.daysToEvent <= DETAIL_DAYS);
  const far = later.filter(({ cd }) => cd.state === "wkrotce" && cd.daysToEvent > DETAIL_DAYS);
  const months = groupByMonth(soon);
  const manage = custom?.manage ?? null;
  const own = (occ: Occurrence) => custom?.byId[occ.id];

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={<span className="kick">Kalendarz · najbliższe 12 miesięcy</span>}
        title="Kalendarz marketingowy"
        description="Co nadchodzi, kiedy zacząć przygotowania i co zrobić teraz. Terminy faz to sugestie z praktyki, nie sztywne reguły."
        actions={
          manage ? <CustomEventsHeaderAction clientSlug={manage.clientSlug} today={today} state={manage.state} /> : null
        }
      />

      <BranchFilter base={base} picked={picked} />

      {events.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="Brak wydarzeń dla tych branż"
          description="Wybierz inne branże albo pokaż wszystkie wydarzenia."
          action={
            <Link
              href={`${base}/kalendarz`}
              className="inline-flex min-h-11 items-center rounded-full bg-anchor px-5 text-[15px] font-medium text-anchor-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Pokaż wszystkie
            </Link>
          }
        />
      ) : null}

      {now.length > 0 ? (
        <section aria-labelledby="kal-teraz" className="space-y-4">
          <SectionTitle id="kal-teraz" title="Teraz" count={now.length} />
          <div className={CARD_GRID}>
            {now.map(({ occ, cd }) => (
              <EventCard
                key={`${occ.id}-${occ.day}`}
                occ={occ}
                cd={cd}
                today={today}
                showDelivery={showDelivery}
                yearAgo={yearAgoSlot(yearAgo, `${occ.id}-${occ.day}`)}
                own={own(occ)}
                manageSlug={manage?.clientSlug ?? null}
                planOpen={openPlan === occasionKey(occ)}
              />
            ))}
          </div>
        </section>
      ) : null}

      {months.map((m) => (
        <section key={m.key} aria-labelledby={`kal-${m.key}`} className="space-y-4">
          <SectionTitle id={`kal-${m.key}`} title={m.title} count={m.items.length} />
          <div className={CARD_GRID}>
            {m.items.map(({ occ, cd }) => (
              <EventCard
                key={`${occ.id}-${occ.day}`}
                occ={occ}
                cd={cd}
                today={today}
                showDelivery={showDelivery}
                yearAgo={yearAgoSlot(yearAgo, `${occ.id}-${occ.day}`)}
                own={own(occ)}
                manageSlug={manage?.clientSlug ?? null}
                planOpen={openPlan === occasionKey(occ)}
              />
            ))}
          </div>
        </section>
      ))}

      {far.length > 0 ? (
        <section aria-labelledby="kal-dalej" className="space-y-4">
          <SectionTitle id="kal-dalej" title="Dalej w roku" count={far.length} />
          <ul className="glass divide-y divide-[var(--line)] rounded-card px-[22px]">
            {far.map(({ occ, cd }) => {
              const mine = own(occ);
              return (
              <li key={`${occ.id}-${occ.day}`} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-medium">
                    {occ.name}
                    {mine ? <OwnTag /> : null}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {occ.approximate ? "ok. " : ""}
                    {rangeLabel(occ.start, occ.end, today)}
                    {cd.state === "wkrotce" ? ` · przygotowanie od ${dayLabel(cd.next.start)}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <p className="text-[15px] tabular-nums text-ink-2">
                    {cd.state === "wkrotce" ? inDays(cd.daysToEvent) : ""}
                  </p>
                  {manage && mine ? (
                    <CustomEventEditButton clientSlug={manage.clientSlug} today={today} event={mine} compact />
                  ) : null}
                </div>
              </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

type YearAgoMap = Record<string, YearAgo>;
type YearAgoSource = YearAgoMap | Promise<YearAgoMap>;

/** One card's "Rok temu" line: at once from a map, streamed in from a promise. */
function yearAgoSlot(source: YearAgoSource, key: string): React.ReactNode {
  if (source instanceof Promise) {
    return (
      <Suspense fallback={null}>
        <LateYearAgoLine source={source} k={key} />
      </Suspense>
    );
  }
  const data = source[key];
  return data ? <YearAgoLine data={data} /> : null;
}

async function LateYearAgoLine({ source, k }: { source: Promise<YearAgoMap>; k: string }) {
  const data = (await source)[k];
  return data ? <YearAgoLine data={data} /> : null;
}

function groupByMonth(items: Array<{ occ: Occurrence; cd: Countdown }>) {
  const out: Array<{ key: string; title: string; items: typeof items }> = [];
  for (const it of items) {
    const key = it.occ.start.slice(0, 7);
    let group = out.find((g) => g.key === key);
    if (!group) {
      group = { key, title: `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, items: [] };
      out.push(group);
    }
    group.items.push(it);
  }
  return out;
}

function OwnTag() {
  return (
    <span className={cn(TAG, "bg-lime-soft text-foreground")} title="Wydarzenie dodane dla tego klienta">
      Własne
    </span>
  );
}

function SectionTitle({ id, title, count }: { id: string; title: string; count: number }) {
  return (
    <h2 id={id} className="flex items-center gap-3">
      <span className="text-[22px] font-medium tracking-[-0.03em]">{title}</span>
      <span aria-hidden className="h-px flex-1 bg-line" />
      <span className="kick tabular-nums">{count}</span>
    </h2>
  );
}

function BranchFilter({ base, picked }: { base: string; picked: Branch[] }) {
  const hrefFor = (next: Branch[]) =>
    next.length ? `${base}/kalendarz?branze=${next.join(",")}` : `${base}/kalendarz`;
  const chip =
    "inline-flex min-h-9 items-center rounded-full px-3.5 text-[14px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <nav aria-label="Branże" className="space-y-2" data-print-hide>
      <p className="text-sm text-muted-foreground">Pokaż wydarzenia dla branż:</p>
      <ul className="flex flex-wrap gap-2">
        <li>
          <Link
            href={hrefFor([])}
            aria-current={picked.length === 0 ? "true" : undefined}
            className={cn(
              chip,
              picked.length === 0 ? "bg-anchor text-anchor-foreground" : "bg-chip text-ink-2 hover:text-foreground"
            )}
          >
            Wszystkie
          </Link>
        </li>
        {BRANCHES.map((b) => {
          const on = picked.includes(b.id);
          const next = on ? picked.filter((p) => p !== b.id) : [...picked, b.id];
          return (
            <li key={b.id}>
              <Link
                href={hrefFor(next)}
                aria-pressed={on}
                className={cn(chip, on ? "bg-anchor text-anchor-foreground" : "bg-chip text-ink-2 hover:text-foreground")}
              >
                {b.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function statusLine(cd: Countdown): { lead: string; detail: string | null } {
  if (cd.state === "trwa") {
    return {
      lead: cd.daysLeft === 0 ? "Trwa - ostatni dzień" : `Trwa - jeszcze ${cd.daysLeft === 1 ? "1 dzień" : `${cd.daysLeft} dni`}`,
      detail: null,
    };
  }
  if (cd.state === "faza") {
    return {
      lead: `Teraz: ${cd.phase.label.toLowerCase()}`,
      detail: cd.next && cd.daysToNext !== null ? `${cd.next.label} ${inDays(cd.daysToNext)}` : null,
    };
  }
  return { lead: `${cd.next.label} ${inDays(cd.daysToNext)}`, detail: null };
}

function EventCard({
  occ,
  cd,
  today,
  showDelivery,
  yearAgo,
  own,
  manageSlug,
  planOpen,
}: {
  occ: Occurrence;
  cd: Countdown;
  today: string;
  showDelivery: boolean;
  /** The "Rok temu" line (yearAgoSlot), or nothing. */
  yearAgo?: React.ReactNode;
  /** Set when this is one of the client's own events. */
  own?: CustomEvent;
  /** Agency: the slug to edit `own` under; null = read-only. */
  manageSlug: string | null;
  planOpen: boolean;
}) {
  const status = statusLine(cd);
  const activeKey = cd.state === "faza" ? cd.phase.key : cd.state === "trwa" ? "szczyt" : null;
  const active = occ.phases.find((p) => p.key === activeKey) ?? null;
  const cutoff = showDelivery && occ.deliveryCutoff && occ.deliveryCutoff >= today ? occ.deliveryCutoff : null;

  return (
    <article id={`okazja-${occasionKey(occ)}`} className="glass flex scroll-mt-24 flex-col rounded-card p-[22px]">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[17px] font-medium tracking-[-0.015em]">{occ.name}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {occ.approximate ? "ok. " : ""}
            {rangeLabel(occ.start, occ.end, today)}
            {occ.start === occ.end ? ` · ${weekdayLabel(occ.start)}` : ""}
          </p>
        </div>
        <div className="max-w-[50%] shrink-0 text-right">
          <p className="text-[22px] font-medium leading-none tracking-[-0.03em] tabular-nums">
            {cd.state === "trwa" ? "trwa" : inDays(cd.daysToEvent)}
          </p>
          <p className="mt-1 flex flex-wrap justify-end gap-1">
            {own ? <OwnTag /> : null}
            <span className={cn(TAG, "bg-chip text-ink-2")}>{SIZE_LABEL[occ.size]}</span>
            {occ.approximate ? <span className={cn(TAG, "bg-chip text-ink-2")}>Do potwierdzenia</span> : null}
          </p>
        </div>
      </div>

      {occ.note ? (
        <p className={cn("mt-3 text-[15px] leading-relaxed text-ink-2", own && "whitespace-pre-line")}>{occ.note}</p>
      ) : null}

      <div className="mt-4 rounded-[16px] bg-chip px-4 py-3">
        <p className="text-[15px] font-medium">
          {status.lead}
          {status.detail ? <span className="font-normal text-muted-foreground"> · {status.detail}</span> : null}
        </p>
        {active ? <p className="mt-0.5 text-sm text-ink-2">Co robimy: {active.todo}.</p> : null}
      </div>

      <ol className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4" aria-label="Fazy">
        {occ.phases.map((p) => {
          const isActive = p.key === activeKey;
          const isPast = p.end < today;
          return (
            <li key={p.key} className="min-w-0">
              <span
                aria-hidden
                className={cn(
                  "mb-1.5 block h-1 rounded-full",
                  isActive ? "bg-lime" : isPast ? "bg-ink-3 opacity-40" : "bg-line"
                )}
              />
              <p className={cn("text-[13px] font-medium", isPast && !isActive ? "text-muted-foreground" : "text-foreground")}>
                {p.label}
                {isActive ? <span className="sr-only"> (teraz)</span> : null}
              </p>
              <p className="text-[12px] tabular-nums text-muted-foreground">od {dayLabel(p.start)}</p>
            </li>
          );
        })}
      </ol>

      {cutoff ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-ink-2">
          <Truck className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
          Ostatni dzień zamówień z dostawą na czas: ok. {dayLabel(cutoff)} ({inDays(daysBetween(today, cutoff))})
        </p>
      ) : null}

      {yearAgo}
      {own && (own.url || manageSlug) ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          {own.url ? (
            <a
              href={own.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Strona wydarzenia
              <ExternalLink className="h-3.5 w-3.5 text-ink-3" aria-hidden />
              <span className="sr-only">(otwiera się w nowej karcie)</span>
            </a>
          ) : (
            <span aria-hidden />
          )}
          {manageSlug ? <CustomEventEditButton clientSlug={manageSlug} today={today} event={own} /> : null}
        </div>
      ) : null}

      <PromotionPlan occ={occ} today={today} shop={showDelivery} open={planOpen} />
    </article>
  );
}

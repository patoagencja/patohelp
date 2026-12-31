"use client";

import { MessageSquareText } from "lucide-react";

import { ApprovalMedia } from "@/components/dashboard/approvals/approval-media";
import { StatusPill, day, moment } from "@/components/dashboard/approvals/atoms";
import type { ApprovalItem } from "@/lib/approvals/rules";
import { cn } from "@/lib/utils";

// Versions of one design (migration 0053): the switch over the preview, the
// client's last request next to a new version, and the full history list.

/**
 * "Wersja 1 · Wersja 2" over the preview, oldest first - the order the
 * design was made in. Renders nothing for a design with one version.
 */
export function VersionTabs({
  chain,
  viewId,
  onView,
  className,
}: {
  chain: readonly ApprovalItem[];
  viewId: string;
  onView: (id: string) => void;
  className?: string;
}) {
  if (chain.length < 2) return null;
  const headId = chain[chain.length - 1].id;
  return (
    <div
      role="group"
      aria-label="Wersje projektu"
      className={cn(
        "glass-tip flex max-w-full gap-1 overflow-x-auto rounded-full p-1 [scrollbar-width:none]",
        className
      )}
    >
      {chain.map((v) => {
        const on = v.id === viewId;
        return (
          <button
            key={v.id}
            type="button"
            onClick={() => onView(v.id)}
            aria-pressed={on}
            title={v.id === headId ? "Aktualna wersja" : `Wersja ${v.version} - ${v.status === "changes_requested" ? "odesłana do poprawki" : "poprzednia"}`}
            className={cn(
              "h-8 shrink-0 rounded-full px-3 text-[13px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-anchor text-anchor-foreground" : "text-ink-2 hover:bg-[var(--chip-hover)]"
            )}
          >
            Wersja {v.version}
          </button>
        );
      })}
    </div>
  );
}

/**
 * What the client asked for on the previous version, right next to the new
 * one: the client reads "Twoje uwagi", the agency "Uwagi klienta".
 */
export function PreviousRequest({
  version,
  comment,
  isAgency,
  onCompare,
}: {
  version: number;
  comment: string;
  isAgency: boolean;
  /** Puts the previous version in the preview; omitted = no link. */
  onCompare?: () => void;
}) {
  return (
    <figure className="space-y-2.5 rounded-[20px] bg-warning-soft px-4 py-3.5">
      <figcaption className="flex items-center gap-2 text-[13px] font-medium text-warning">
        <MessageSquareText className="h-4 w-4 shrink-0" aria-hidden strokeWidth={2} />
        {isAgency ? `Uwagi klienta do wersji ${version}` : `Twoje uwagi do wersji ${version}`}
      </figcaption>
      <blockquote className="line-clamp-6 whitespace-pre-line text-[15px] leading-relaxed text-foreground">{comment}</blockquote>
      {onCompare ? (
        <button
          type="button"
          onClick={onCompare}
          className="-mx-1 inline-flex h-8 items-center rounded-full px-1 text-[13px] font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Porównaj z wersją {version}
        </button>
      ) : null}
    </figure>
  );
}

/**
 * Every version, newest first, each with its decision and comment. A row
 * puts that version in the preview; the one on screen is marked.
 */
export function VersionHistory({
  chain,
  viewId,
  onView,
}: {
  chain: readonly ApprovalItem[];
  viewId: string;
  onView: (id: string) => void;
}) {
  if (chain.length < 2) return null;
  const headId = chain[chain.length - 1].id;
  const newestFirst = [...chain].reverse();
  return (
    <section aria-labelledby="akceptacja-wersje" className="space-y-2.5">
      <h3 id="akceptacja-wersje" className="kick">
        Historia wersji · {chain.length}
      </h3>
      <ol className="space-y-1.5">
        {newestFirst.map((v) => {
          const on = v.id === viewId;
          return (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => onView(v.id)}
                aria-pressed={on}
                className={cn(
                  "flex w-full items-start gap-3 rounded-[18px] p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "bg-chip" : "hover:bg-chip/60"
                )}
              >
                <span
                  className={cn(
                    "h-14 w-14 shrink-0 overflow-hidden rounded-[12px] bg-chip",
                    on && "ring-2 ring-anchor ring-offset-2 ring-offset-background"
                  )}
                >
                  <ApprovalMedia item={v} variant="thumb" />
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-medium tabular-nums">Wersja {v.version}</span>
                    {v.id === headId ? <span className="text-xs text-ink-3">aktualna</span> : null}
                    <StatusPill status={v.status} />
                  </span>
                  <span className="block text-xs text-ink-3">
                    {[`wysłana ${day(v.createdAt)}`, v.decidedAt ? `decyzja ${moment(v.decidedAt)}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {v.comment ? (
                    <span
                      className={cn(
                        "mt-1.5 block whitespace-pre-line border-l-2 pl-3 text-[13px] leading-relaxed text-ink-2",
                        v.status === "changes_requested" ? "border-warning-fill" : "border-line"
                      )}
                    >
                      {v.comment}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

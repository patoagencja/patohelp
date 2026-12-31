"use client";

import { MessageCircleQuestion, MessagesSquare } from "lucide-react";

import { openAskUs, useAskUsHost } from "@/components/dashboard/ask-us/bridge";
import type { AskTarget } from "@/lib/ask-us/rules";
import { cn } from "@/lib/utils";

/**
 * "Zapytaj nas" on a card. Renders nothing unless the panel's host is
 * mounted (a client viewer, migration 0052 run), so it can sit in shared
 * components (the demo, agency viewers) at no cost.
 *
 * - "icon": a quiet round button. With a mouse it shows on hover/focus of
 *   the nearest `group/ask` ancestor (the tile, row or card); on touch
 *   screens, where nothing hovers, it stays visible in a muted ink.
 * - "link": a small chip with words, for places with room (an alert's
 *   "Więcej" panel).
 */
export function AskUsButton({
  target,
  variant = "icon",
  className,
}: {
  target: AskTarget;
  variant?: "icon" | "link";
  className?: string;
}) {
  const host = useAskUsHost();
  if (!host) return null;
  const label = target.label ? `Zapytaj nas o: ${target.label}` : "Zapytaj nas";
  const open = (e: React.MouseEvent) => {
    // Tiles and rows are clickable themselves (a tile picks the chart's
    // metric): the question shouldn't do that too.
    e.stopPropagation();
    e.preventDefault();
    openAskUs(target);
  };

  if (variant === "link") {
    return (
      <button
        type="button"
        onClick={open}
        data-present-hide
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-full bg-chip px-4 text-sm font-medium text-foreground transition-[background-color,transform] duration-200 hover:bg-[var(--chip-hover)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:active:scale-100 print:hidden",
          className
        )}
      >
        <MessageCircleQuestion className="h-4 w-4 text-ink-2" strokeWidth={1.9} aria-hidden />
        Zapytaj nas
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={open}
      aria-label={label}
      title="Zapytaj nas"
      data-present-hide
      className={cn(
        // 32px visual, 44px touch target (the ::before reaches past it).
        "relative inline-grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 transition-[opacity,background-color,color] duration-200 before:absolute before:-inset-1.5 before:content-[''] hover:bg-[var(--chip-hover)] hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden",
        "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/ask:opacity-100 [@media(hover:hover)]:group-focus-within/ask:opacity-100",
        className
      )}
    >
      <MessageCircleQuestion className="h-4 w-4" strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/**
 * The "…" menu's entries: "Zapytaj nas" (about the page you're on) and,
 * once there are some, "Twoje pytania". `wrap` is the menu's own
 * close-then-run helper, so focus returns to the menu button after.
 */
export function AskUsMenuItems({
  className,
  wrap,
}: {
  className: string;
  wrap: (fn: () => void) => () => void;
}) {
  const host = useAskUsHost();
  if (!host) return null;
  return (
    <>
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        className={className}
        onClick={wrap(() => openAskUs({ card: "page", label: "" }))}
      >
        <MessageCircleQuestion className="h-4 w-4 text-muted-foreground" aria-hidden />
        <span className="flex-1">Zapytaj nas</span>
      </button>
      {host.count > 0 ? (
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={className}
          onClick={wrap(() => openAskUs({ card: "page", label: "" }, "list"))}
        >
          <MessagesSquare className="h-4 w-4 text-muted-foreground" aria-hidden />
          <span className="flex-1">Twoje pytania</span>
          <span className="text-xs tabular-nums text-muted-foreground">{host.count}</span>
        </button>
      ) : null}
    </>
  );
}

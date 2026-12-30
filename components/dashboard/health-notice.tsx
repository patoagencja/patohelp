"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, ArrowRight, ChevronDown, Clock, Info, PauseCircle, RefreshCw, type LucideIcon } from "lucide-react";

import type { NoticeIcon, NoticeLine } from "@/lib/dashboard/health-notice";
import { cn } from "@/lib/utils";

const ICONS: Record<NoticeIcon, LucideIcon> = {
  alert: AlertTriangle,
  clock: Clock,
  refresh: RefreshCw,
  pause: PauseCircle,
  info: Info,
};

/**
 * One data-source notice (lib/dashboard/health-notice.ts): a single 48 px
 * line inside the page gutters - an icon, one sentence, a link to Połączenia
 * when it helps and, for the agency, "Szczegóły" opening the technical list
 * (`children`, server-rendered) under the same rounded surface. A subtle
 * amber tint when someone has to act, the quiet chip otherwise.
 */
export function HealthNotice({ line, children }: { line: NoticeLine; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // On Połączenia itself the link would point at the page you're on.
  const here = usePathname() === line.link?.href;
  const Icon = ICONS[line.icon];
  const warning = line.tone === "warning";
  const hasDetails = Boolean(children) && line.details;
  return (
    <div
      role={warning ? "status" : undefined}
      className={cn("rounded-[24px]", warning ? "bg-warning-soft/60 dark:bg-warning-soft/50" : "bg-chip")}
    >
      <div className="flex min-h-12 items-center gap-3 py-1.5 pl-1.5 pr-1.5 sm:pr-2">
        <span
          aria-hidden
          className={cn(
            "grid h-9 w-9 shrink-0 place-items-center rounded-full bg-card/80 dark:bg-chip",
            warning ? "text-warning" : "text-ink-2"
          )}
        >
          <Icon className="h-4 w-4" strokeWidth={2} />
        </span>
        <p className="min-w-0 flex-1 text-sm font-medium leading-snug text-foreground">{line.text}</p>
        {line.link && !here ? (
          <Link
            href={line.link.href}
            aria-label={line.link.label}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium text-foreground transition-colors duration-200 hover:bg-card/80 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none dark:hover:bg-chip sm:px-3"
          >
            <span className="hidden sm:inline">{line.link.label}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        ) : null}
        {hasDetails ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-ink-2 transition-colors duration-200 hover:bg-card/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none dark:hover:bg-chip sm:px-3"
          >
            <span className="sr-only sm:not-sr-only">Szczegóły</span>
            <ChevronDown
              className={cn("h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
              aria-hidden
            />
          </button>
        ) : null}
      </div>
      {hasDetails && open ? (
        <div
          id={panelId}
          className="mx-1.5 mb-1.5 rounded-[18px] bg-card/70 px-4 py-3.5 text-sm text-ink-2 animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none dark:bg-chip sm:px-5"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

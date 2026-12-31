import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * The page title's type (2026 pastel skin): big and light, the same on
 * every page - PageHeader, the Reklamy / Kreacje header (AdsPageHeader) and
 * Alerty all use it, so moving between tabs never changes the heading's
 * size or weight.
 */
export const pageTitleClass =
  "text-[2.5rem] font-light leading-[1.02] tracking-[-0.05em] text-foreground sm:text-[3.25rem]";

/** The one plain sentence under a page title. */
export const pageLeadClass = "max-w-2xl text-base leading-relaxed text-ink-2";

/**
 * Every page opens the same way so a first-time visitor knows where they
 * are: a mono kicker, a title, one plain sentence saying what question the
 * page answers, and (optionally) the page's controls on the right - usually
 * the date range picker. Kept outside the presentation slides' internals:
 * render it as the first child of the page container. Section tabs
 * (Sprzedaż | Wynik) go right under it, as on Reklamy.
 */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: React.ReactNode;
  /** One sentence, plain Polish: what this page answers. */
  description?: React.ReactNode;
  /** Right-aligned controls (date range, PDF). Wraps under on phones. */
  actions?: React.ReactNode;
  /** The kicker above the title: `<span className="kick">Sklep · ostatnie 30 dni</span>`. */
  eyebrow?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-5 pt-2 sm:flex-row sm:items-end sm:justify-between sm:gap-6 sm:pt-4",
        className
      )}
    >
      <div className="min-w-0">
        {eyebrow ? <p className="text-sm text-muted-foreground">{eyebrow}</p> : null}
        <h1 className={cn(pageTitleClass, eyebrow ? "mt-2.5" : null)}>{title}</h1>
        {description ? <p className={cn(pageLeadClass, "mt-2.5")}>{description}</p> : null}
      </div>
      {actions ? (
        // min-w-0 on the controls lets a wide one (the date range segments)
        // scroll inside the phone screen instead of widening the page.
        <div
          className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-2 [&>*]:min-w-0 [&>*]:max-w-full"
          data-print-hide
        >
          {actions}
        </div>
      ) : null}
    </header>
  );
}

/**
 * The overview's hero band (benchmark 1, without a photo): a calm aurora
 * of the signature lime, the client's own accent (--client-accent) and
 * olive, fading into the canvas behind the page title and the summary.
 * Purely decorative. Render it anywhere in the page: it is absolutely
 * positioned against the dashboard shell (`relative isolate` wrapper in the
 * layouts) and sits under the content. Hidden in print and while
 * presenting, and never a presentation slide (data-present-hide).
 */
export function HeroBackdrop({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      data-present-hide
      data-print-hide
      className={cn(
        "hero-aurora pointer-events-none absolute inset-x-0 top-0 -z-10 !mt-0 h-[30rem] sm:h-[36rem] print:hidden",
        className
      )}
    />
  );
}

/** Section heading inside a page: title + optional one-line explanation. */
export function SectionHeader({
  title,
  description,
  actions,
  className,
  as: Tag = "h2",
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  as?: "h2" | "h3";
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0 space-y-1">
        <Tag className="text-section-title text-foreground">{title}</Tag>
        {description ? (
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

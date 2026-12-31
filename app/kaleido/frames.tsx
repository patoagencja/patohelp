import Image from "next/image";

import { cn } from "@/lib/utils";

import type { Shot } from "./shots";

/**
 * A plain browser window: three dots and the page's name, then whatever
 * goes inside. No address bar - the demo's real URLs would only date the
 * picture.
 */
export function WindowFrame({
  label,
  className,
  bodyClassName,
  children,
}: {
  label: string;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <figure
      className={cn(
        "overflow-hidden rounded-[18px] border border-line bg-card shadow-raised sm:rounded-[24px]",
        className
      )}
    >
      <div aria-hidden className="flex items-center gap-1.5 border-b border-line bg-chip px-3 py-2 sm:px-4 sm:py-2.5">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-coral/80" />
        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber" />
        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-lime" />
        <span className="mx-auto min-w-0 truncate px-3 font-mono text-[11px] tracking-[0.04em] text-ink-3">{label}</span>
        {/* Balances the dots so the label sits in the middle. */}
        <span className="w-[38px] shrink-0" />
      </div>
      <div className={bodyClassName}>{children}</div>
    </figure>
  );
}

/** A screenshot in the browser window. */
export function BrowserFrame({
  shot,
  label,
  sizes,
  priority = false,
  className,
}: {
  shot: Shot;
  label: string;
  /** next/image `sizes`: how wide the frame is at each breakpoint. */
  sizes: string;
  priority?: boolean;
  className?: string;
}) {
  return (
    <WindowFrame label={label} className={className}>
      <Image
        src={shot.src}
        width={shot.width}
        height={shot.height}
        alt={shot.alt}
        sizes={sizes}
        priority={priority}
        className="block h-auto w-full"
      />
    </WindowFrame>
  );
}

/**
 * A screenshot in a phone. The bezel is the toast ink, dark in both themes
 * (a light phone on the dark page would read as a hole); the earpiece sits
 * in the bezel so nothing covers the app's own header.
 */
export function PhoneFrame({ shot, sizes, className }: { shot: Shot; sizes: string; className?: string }) {
  return (
    <figure
      className={cn(
        "relative mx-auto w-full max-w-[18.5rem] rounded-[44px] bg-tooltip px-2.5 pb-2.5 pt-7 shadow-raised",
        className
      )}
    >
      <span aria-hidden className="absolute left-1/2 top-3 h-1.5 w-14 -translate-x-1/2 rounded-full bg-tooltip-foreground/25" />
      <Image
        src={shot.src}
        width={shot.width}
        height={shot.height}
        alt={shot.alt}
        sizes={sizes}
        className="block h-auto w-full rounded-[34px]"
      />
    </figure>
  );
}

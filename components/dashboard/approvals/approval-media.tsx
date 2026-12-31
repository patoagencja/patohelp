import { Film, ImageOff, Play } from "lucide-react";

import type { ApprovalItem } from "@/lib/approvals/rules";
import { cn } from "@/lib/utils";

/**
 * One design as an image or a video. `stage` = the big preview: the file at
 * its own proportions (never cropped, never upscaled past its size), video
 * with controls. `thumb` = a small tile for grids and lists, the design
 * whole on a mat: a muted first frame for videos, with a play mark.
 */
export function ApprovalMedia({
  item,
  variant,
  className,
}: {
  item: Pick<ApprovalItem, "url" | "kind" | "title">;
  variant: "stage" | "thumb";
  className?: string;
}) {
  if (!item.url) {
    return (
      <span
        role="img"
        aria-label={`${item.title}: podgląd niedostępny`}
        className={cn("grid place-items-center text-ink-3", variant === "thumb" ? "h-full w-full" : "h-64 w-full", className)}
      >
        <span className="flex flex-col items-center gap-2 text-center text-xs">
          <ImageOff className="h-6 w-6" strokeWidth={1.7} aria-hidden />
          {variant === "stage" ? "Podgląd chwilowo niedostępny - odśwież stronę." : null}
        </span>
      </span>
    );
  }

  if (variant === "thumb") {
    // The whole design on a mat, never cropped: a banner keeps its words,
    // a story its full height.
    return (
      <span className={cn("relative grid h-full w-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center p-[9%]", className)}>
        {item.kind === "video" ? (
          <>
            {/* Behind the video: what shows until (or if) a frame paints. */}
            <Film aria-hidden className="absolute h-6 w-6 text-ink-3" strokeWidth={1.6} />
            {/* #t nudges browsers to paint the first frame as a poster. */}
            <video
              src={`${item.url}#t=0.1`}
              muted
              playsInline
              preload="metadata"
              tabIndex={-1}
              aria-hidden
              className="relative max-h-full max-w-full rounded-[6px] object-contain shadow-[0_6px_18px_-8px_rgb(0_0_0/0.35)]"
            />
            <span
              aria-hidden
              className="absolute bottom-2 left-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm"
            >
              <Play className="h-3.5 w-3.5 translate-x-px fill-current" />
            </span>
          </>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- signed Storage URLs, shown as they are
          <img
            src={item.url}
            alt=""
            loading="lazy"
            decoding="async"
            className="max-h-full max-w-full rounded-[6px] object-contain shadow-[0_6px_18px_-8px_rgb(0_0_0/0.35)]"
          />
        )}
      </span>
    );
  }

  return item.kind === "video" ? (
    <video
      key={item.url}
      src={item.url}
      controls
      playsInline
      preload="metadata"
      aria-label={item.title}
      className={cn("block h-auto w-auto max-w-full object-contain", className)}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- signed Storage URLs, shown as they are
    <img
      key={item.url}
      src={item.url}
      alt={item.title}
      decoding="async"
      className={cn("block h-auto w-auto max-w-full object-contain", className)}
    />
  );
}

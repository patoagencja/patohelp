import type { CSSProperties } from "react";

import { markWeight, type BrandMark } from "@/lib/branding/brand-mark";

/**
 * The client's own mark as the page's faint watermark, in place of
 * Kaleido's (never both), in the same corner. A one-colour silhouette of
 * their app icon or logo (lib/branding/brand-mark.ts), painted in the
 * theme's deep brand ink through a CSS mask - so it follows light and dark
 * and never shows the logo's own colours. The mask is a small data URI made
 * on the server: a mask with the client's own URL would be fetched in CORS
 * mode and stay empty on a host without CORS headers.
 *
 * Smaller and fainter than Kaleido's wordmark: an icon is a dense shape, and
 * at the wordmark's size and opacity it read as a grey sticker. Dense marks
 * get a little less opacity, airy ones a little more (markWeight), so every
 * client's mark is equally quiet.
 *
 * Behind the content (needs an `isolate` ancestor, like the Sky). Hidden on
 * phones like Kaleido's mark (the tab bar owns that corner), and while
 * presenting and on paper (data-present-hide covers both): the presentation
 * header and the printed page carry the logo itself.
 */
export function BrandWatermark({ mark }: { mark: BrandMark }) {
  const style = {
    WebkitMaskImage: `url("${mark.src}")`,
    maskImage: `url("${mark.src}")`,
    WebkitMaskRepeat: "no-repeat",
    maskRepeat: "no-repeat",
    WebkitMaskSize: "contain",
    maskSize: "contain",
    WebkitMaskPosition: "right bottom",
    maskPosition: "right bottom",
    aspectRatio: `${mark.width} / ${mark.height}`,
    "--wm-weight": markWeight(mark.ink),
  } as CSSProperties;
  return (
    <div
      aria-hidden
      data-present-hide
      style={style}
      className="pointer-events-none fixed bottom-6 right-8 -z-[5] hidden h-[clamp(3.5rem,5.5vw,6rem)] max-w-[16vw] select-none bg-anchor opacity-[calc(var(--wm-weight)*0.05)] dark:opacity-[calc(var(--wm-weight)*0.04)] md:block"
    />
  );
}

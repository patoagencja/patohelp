import zlib from "node:zlib";
import { cache } from "react";
import { revalidateTag, unstable_cache } from "next/cache";

import { encodeMaskPng, maskInk, silhouetteMask, svgMarkSource, type BrandMark } from "@/lib/branding/brand-mark";
import { decodePng } from "@/lib/branding/logo-look";
import { inflate, readImageBytes, retryImageNow, urlTag } from "@/lib/branding/logo-look-fetch";

// SERVER ONLY. The client's mark for the background watermark (lib/branding/
// brand-mark.ts): their app icon, else their logo, read once through the
// SSRF-safe GET, reduced to a one-colour silhouette and cached per URL for a
// week as a small data URI. The page paints that data URI through a CSS
// mask - never the client's own URL, which a mask would fetch in CORS mode
// and a host without CORS headers would refuse (an empty watermark).

const WEEK = 7 * 24 * 60 * 60;
/** A page never waits longer than this for an uncached mark. */
const PAGE_BUDGET_MS = 2_500;

const deflate = (data: Uint8Array) => new Uint8Array(zlib.deflateSync(data, { level: 9 }));

/** One image's silhouette as a mask data URI; null when it has no usable shape. */
async function markFrom(url: string): Promise<BrandMark | null> {
  const bytes = await readImageBytes(url);
  if (!bytes) return null;
  const png = decodePng(bytes, inflate);
  if (png) {
    const mask = silhouetteMask(png);
    if (!mask) return null;
    const src = `data:image/png;base64,${Buffer.from(encodeMaskPng(mask, deflate)).toString("base64")}`;
    return { src, width: mask.width, height: mask.height, ink: maskInk(mask) };
  }
  const svg = svgMarkSource(new TextDecoder("utf-8").decode(bytes.subarray(0, 64 * 1024)));
  if (!svg) return null;
  return {
    src: `data:image/svg+xml;base64,${Buffer.from(svg.svg, "utf8").toString("base64")}`,
    width: svg.width,
    height: svg.height,
    ink: null,
  };
}

async function readMark(iconUrl: string | null, logoUrl: string | null): Promise<BrandMark | null> {
  // The icon / monogram first: it is the mark at its most compact. An icon
  // made from the logo has the logo's URL - read once.
  for (const url of iconUrl === logoUrl ? [iconUrl] : [iconUrl, logoUrl]) {
    if (!url) continue;
    const mark = await markFrom(url);
    if (mark) return mark;
  }
  return null;
}

const remote = (urls: (string | null)[]) => urls.filter((u): u is string => Boolean(u?.startsWith("https:")));

function cachedMark(iconUrl: string | null, logoUrl: string | null): Promise<BrandMark | null> {
  const fetched = remote([iconUrl, logoUrl]);
  // Inline images (the demo's) are read in-process: nothing to fetch or cache.
  if (!fetched.length) return readMark(iconUrl, logoUrl);
  return unstable_cache(() => readMark(iconUrl, logoUrl), ["brand-mark-v1", iconUrl ?? "", logoUrl ?? ""], {
    revalidate: WEEK,
    tags: fetched.map((u) => urlTag("brand-mark", u)),
  })();
}

/**
 * The client's watermark mark for a page render: the cached silhouette, or
 * null (Kaleido's own watermark stays) when there is no icon or logo, none
 * has a usable shape, or an uncached read takes longer than the page should
 * wait. Request-deduped.
 */
export const getBrandMark = cache(
  async (iconUrl: string | null | undefined, logoUrl: string | null | undefined): Promise<BrandMark | null> => {
    if (!iconUrl && !logoUrl) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), PAGE_BUDGET_MS);
    });
    try {
      return await Promise.race([cachedMark(iconUrl ?? null, logoUrl ?? null).catch(() => null), budget]);
    } finally {
      clearTimeout(timer);
    }
  }
);

/** After a save: forget the old silhouette and build the new one now. Never throws. */
export async function refreshBrandMark(iconUrl: string | null, logoUrl: string | null): Promise<void> {
  for (const url of remote([iconUrl, logoUrl])) {
    retryImageNow(url);
    revalidateTag(urlTag("brand-mark", url));
  }
  try {
    await cachedMark(iconUrl, logoUrl);
  } catch {
    // The next page view tries again.
  }
}

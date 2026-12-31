import zlib from "node:zlib";
import { cache } from "react";
import { revalidateTag, unstable_cache } from "next/cache";

import { createBackoff } from "@/lib/branding/backoff";
import { safeGet } from "@/lib/branding/fetch";
import { classifyLogoBytes, type LogoLook } from "@/lib/branding/logo-look";

// SERVER ONLY. Reads a client's logo once and remembers how it should sit on
// the header (lib/branding/logo-look.ts). The image is fetched through the
// SSRF-safe GET the website fetch uses, the answer cached per logo URL in
// Next's data cache for a week - so a page load reads a cached answer, and
// the external host is asked again only when the URL changes, the week runs
// out, or the agency saves the logo again (refreshLogoLook).

const MAX_LOGO_BYTES = 1.5 * 1024 * 1024;
const WEEK = 7 * 24 * 60 * 60;
/** A page never waits longer than this for an uncached logo. */
const PAGE_BUDGET_MS = 2_500;

export const inflate = (data: Uint8Array, maxOutputLength: number) =>
  new Uint8Array(zlib.inflateSync(data, { maxOutputLength: Math.max(64, maxOutputLength) }));

/** Thrown for "couldn't reach it right now": not cached, tried again later. */
class TransientLogoError extends Error {}

/**
 * "Later" means after this: a miss isn't cached, so without it a hanging
 * host cost every page view a new fetch and the layout its whole budget.
 */
const TRANSIENT_BACKOFF_MS = 5 * 60_000;
const transient = createBackoff(TRANSIENT_BACKOFF_MS);

function transientFailure(url: string, reason: string): TransientLogoError {
  transient.note(url);
  return new TransientLogoError(reason);
}

/** An explicit read (the agency saving or previewing) tries a held-off host now. */
export function retryImageNow(url: string | null | undefined): void {
  if (url) transient.clear(url);
}

function dataUriBytes(url: string): Uint8Array | null {
  const m = /^data:image\/[a-z0-9.+-]+(?:;charset=[\w-]+)?(;base64)?,([\s\S]*)$/i.exec(url);
  if (!m) return null;
  try {
    const bytes = m[1] ? Buffer.from(m[2], "base64") : Buffer.from(decodeURIComponent(m[2]), "utf8");
    return bytes.length <= MAX_LOGO_BYTES ? new Uint8Array(bytes) : null;
  } catch {
    return null;
  }
}

/**
 * A logo / icon file's bytes: inline data: URIs in-process (the demo), https
 * through the SSRF-safe GET. Null for anything that won't come back (a
 * blocked or unknown host, a 404, too big); throws TransientLogoError for
 * "couldn't reach it right now", so callers' caches don't keep the miss.
 */
export async function readImageBytes(url: string): Promise<Uint8Array | null> {
  if (url.startsWith("data:")) return dataUriBytes(url);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (transient.blocked(url)) throw new TransientLogoError("backoff");
  let res;
  try {
    res = await safeGet(parsed, {
      accept: "image/svg+xml,image/png,image/*;q=0.8,*/*;q=0.5",
      maxBytes: MAX_LOGO_BYTES,
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    // A blocked or non-existent host won't come back: remember "unknown".
    if (code === "blocked_host" || code === "dns" || code === "invalid_url") return null;
    throw transientFailure(url, code ?? "network");
  }
  if (res.status >= 500 || res.status === 429) throw transientFailure(url, `http ${res.status}`);
  if (res.status !== 200 || res.truncated) return null;
  return new Uint8Array(res.body.buffer, res.body.byteOffset, res.body.byteLength);
}

async function readLogo(url: string): Promise<LogoLook | null> {
  const bytes = await readImageBytes(url);
  return bytes ? classifyLogoBytes(bytes, inflate) : null;
}

/** Cache tags take 256 characters; a logo URL may have 500. */
export function urlTag(prefix: string, url: string): string {
  let h = 5381;
  for (let i = 0; i < url.length; i++) h = ((h << 5) + h + url.charCodeAt(i)) | 0;
  return `${prefix}:${(h >>> 0).toString(36)}:${url.length}`;
}

const tagFor = (url: string) => urlTag("logo-look", url);

function cachedLook(url: string): Promise<LogoLook | null> {
  if (url.startsWith("data:")) return readLogo(url);
  return unstable_cache(() => readLogo(url), ["logo-look-v1", url], { revalidate: WEEK, tags: [tagFor(url)] })();
}

/**
 * How the logo sits on the header, for a page render: the cached answer, or
 * null (the safe small-plate fallback) when there is no logo, it can't be
 * read, or an uncached read takes longer than the page should wait
 * (`budgetMs`). Request-deduped: the layout and the page share one read.
 * A segment with fetchCache = "force-no-store" skips the data cache (Next
 * reads nothing back there), so such a page should pass a short budget.
 */
export const getLogoLook = cache(async (url: string | null | undefined, budgetMs: number = PAGE_BUDGET_MS): Promise<LogoLook | null> => {
  if (!url) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  try {
    return await Promise.race([cachedLook(url).catch(() => null), budget]);
  } finally {
    clearTimeout(timer);
  }
});

/**
 * The agency just saved this logo (maybe a new file behind the same URL):
 * forget the old answer and read it again now, without the page budget, so
 * the client's next visit finds it cached. Never throws.
 */
export async function refreshLogoLook(url: string | null): Promise<LogoLook | null> {
  if (!url) return null;
  retryImageNow(url);
  if (!url.startsWith("data:")) revalidateTag(tagFor(url));
  try {
    return await cachedLook(url);
  } catch {
    return null;
  }
}

/** One uncached read for the settings preview (agency action). */
export async function previewLogoLook(url: string): Promise<LogoLook | null> {
  retryImageNow(url);
  try {
    return await readLogo(url);
  } catch {
    return null;
  }
}

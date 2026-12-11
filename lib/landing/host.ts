// The sales site lives on the bare domain, the panel on every other host
// (app.kaleidodata.com later, the vercel.app domain today). Only the bare
// domain's "/" is the landing page; every other path there is the same app.
//
// Import-free: lib/landing/host.test.ts runs this file directly under Node's
// type stripping, which can't resolve "@/..." imports.

/** Hosts whose "/" shows the landing page. */
export const LANDING_HOSTS: ReadonlySet<string> = new Set(["kaleidodata.com", "www.kaleidodata.com"]);

/** The landing page's own route (app/kaleido), also the preview on any host. */
export const LANDING_PATH = "/kaleido";

/** Where the landing page lives for search engines and link previews. */
export const LANDING_ORIGIN = "https://kaleidodata.com";

/** "kaleidodata.com:443" / "KaleidoData.com." -> "kaleidodata.com". */
function hostName(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

/**
 * Where to rewrite this request for the landing page, or null to leave it to
 * the panel. Exact "/" only: "/login" or "/demo-full" on the bare domain are
 * the panel's pages like anywhere else.
 */
export function landingRewrite(host: string | null | undefined, pathname: string): string | null {
  if (pathname !== "/" || !host) return null;
  return LANDING_HOSTS.has(hostName(host)) ? LANDING_PATH : null;
}

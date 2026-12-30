import type { AppIcon } from "./app-icon";

// "Zainstaluj aplikację" per client: the web app manifest of /<slug>, so the
// phone installs "Sunew" with Sunew's icon and colour instead of "Kaleido".
// The route serving it is public (the phone fetches manifests without
// cookies), so this builds ONLY brand facts - name, icon URLs, colours,
// where the app opens - never a number from the panel.
//
// Import-free at runtime (types only): the unit tests run it under Node's
// type stripping.

/** --bg (globals.css): the canvas the installed app's first paint lands on. */
export const KALEIDO_CANVAS = "#F5F3EE";

export interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: "any" | "maskable";
}

/** Kaleido's own icons (static files in public/icons; the global
 *  public/manifest.webmanifest lists the same three). */
export const KALEIDO_MANIFEST_ICONS: ManifestIcon[] = [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  // Keeps the glyph in the middle 60% that Android may crop to.
  { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
];

/** Kaleido's home-screen icon for the iPhone (app/apple-icon.png). */
export const KALEIDO_APPLE_ICON = "/apple-icon.png";

/**
 * Only the client's icon when there is one - never mixed with Kaleido's: a
 * Kaleido maskable icon next to it would win on Android, and an exact-size
 * Kaleido icon would beat an SVG one in Chrome's pick.
 */
export function manifestIcons(icon: AppIcon | null): ManifestIcon[] {
  if (!icon) return KALEIDO_MANIFEST_ICONS;
  return [{ src: icon.url, sizes: icon.size ? `${icon.size}x${icon.size}` : "any", type: icon.type, purpose: "any" }];
}

export interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  start_url: string;
  scope: string;
  display: "standalone";
  orientation: "portrait";
  background_color: string;
  theme_color: string;
  icons: ManifestIcon[];
}

const HEX_RE = /^#[0-9a-f]{6}$/i;

/** A client name as an app name: one line, trimmed, of a sane length. */
export function appName(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
  return clean || "Kaleido";
}

export function clientManifest(input: {
  name: string;
  /** The panel's root path: "/sunew", "/demo-full". */
  base: string;
  /** Shops open on "Dziś" (today's sales), everyone else on the overview. */
  shop: boolean;
  icon: AppIcon | null;
  /** clients.brand_color; null keeps the canvas colour. */
  brandColor: string | null;
}): WebAppManifest {
  const name = appName(input.name);
  const base = input.base.replace(/\/+$/, "");
  return {
    // A stable identity per client: switching the start page (a client
    // becoming a shop) must not turn the installed app into a new one.
    id: base,
    name,
    short_name: name,
    description: input.shop
      ? `${name}: wyniki reklam, strony i sklepu w jednym miejscu.`
      : `${name}: wyniki reklam i strony w jednym miejscu.`,
    lang: "pl",
    start_url: input.shop ? `${base}/dzis` : base,
    // No trailing slash: "/sunew" must itself be inside the scope.
    scope: base,
    display: "standalone",
    orientation: "portrait",
    background_color: KALEIDO_CANVAS,
    theme_color: input.brandColor && HEX_RE.test(input.brandColor) ? input.brandColor.toLowerCase() : KALEIDO_CANVAS,
    icons: manifestIcons(input.icon),
  };
}

/**
 * The one path middleware.ts lets through without a session besides the
 * public pages: /<client slug>/manifest.webmanifest (slug shape from
 * lib/clients/slug.ts).
 */
export const CLIENT_MANIFEST_PATH = /^\/[a-z0-9][a-z0-9-]{0,47}\/manifest\.webmanifest$/;

/** The manifest URL a client's pages link to. */
export function clientManifestPath(slug: string): string {
  return `/${slug}/manifest.webmanifest`;
}

import type { AppIcon } from "@/lib/branding/app-icon";
import type { ClientBranding } from "@/lib/dashboard/branding";

// "Panel w barwach klienta" on the public demo: a made-up logo for the
// fictional shop "Mediaspec" (lib/demo/brand.ts) - a screen with a spark and
// a lowercase wordmark in deep teal, deliberately unlike any electronics
// chain's colours. Built from plain shapes and text, shipped inline as a data
// URI so the demo needs no external host (and so it bypasses the https-only
// check on purpose - that check guards values coming from the DB, this one
// is ours). The colours are part of the logo artwork, i.e. data, not UI
// tokens.
// The wordmark switches with the theme: an <img> SVG's prefers-color-scheme
// follows the used color-scheme around it (globals.css sets `color-scheme:
// dark` on .dark), so the dark header gets light text - and the white logo
// plate (ClientBrandMark `plate`) sets it back to light.
const DEMO_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 170 48">
<style>.w{fill:#334155}.a{fill:#0e7490}.s{fill:#0e7490}@media (prefers-color-scheme:dark){.w{fill:#e2e8f0}.a{fill:#5eead4}.s{fill:#14b8a6}}</style>
<rect class="s" x="5" y="9" width="34" height="24" rx="5"/>
<rect class="s" x="16" y="35" width="12" height="3.2" rx="1.6"/>
<path d="M24.6 12.5 16.8 23.4h5.4l-2 7.4 8.6-11.6h-5.5z" fill="#ffffff"/>
<text class="w" x="46" y="31" font-family="Arial,Helvetica,sans-serif" font-size="21" font-weight="800" letter-spacing="-.5">media<tspan class="a">spec</tspan></text>
</svg>`;

/**
 * The app icon artwork: the logo's screen and spark, white on a full-bleed
 * teal square, the glyph inside the middle 60% so Android's mask can't clip
 * it. The PNGs in public/demo are rendered from this (a phone wants PNG).
 */
export const DEMO_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6.35 -4.75 56.7 56.7">
<rect x="-6.35" y="-4.75" width="56.7" height="56.7" fill="#0e7490"/>
<rect x="5" y="9" width="34" height="24" rx="5" fill="#ffffff"/>
<rect x="16" y="35" width="12" height="3.2" rx="1.6" fill="#ffffff"/>
<path d="M24.6 12.5 16.8 23.4h5.4l-2 7.4 8.6-11.6h-5.5z" fill="#0e7490"/>
</svg>`;

/** Rendered from DEMO_ICON_SVG at 512 px (public/demo/mediaspec-icon-512.png);
 *  also the phone header's mark (ClientHeaderBrand shows the icon there). */
export const DEMO_APP_ICON: AppIcon = {
  url: "/demo/mediaspec-icon-512.png",
  type: "image/png",
  size: 512,
  from: "icon",
};

export const DEMO_BRANDING: ClientBranding = {
  logoUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(DEMO_LOGO_SVG)}`,
  brandColor: "#0e7490",
  appIcon: DEMO_APP_ICON,
  whiteLabel: false,
};

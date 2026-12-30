import type { MetadataRoute } from "next";

import { KALEIDO_CANVAS, KALEIDO_MANIFEST_ICONS } from "@/lib/branding/manifest";

// "Dodaj do ekranu początkowego": the panel opens from its own icon, full
// screen, without the browser bar. start_url "/" goes through the usual
// landing redirect (login, the client's overview or the agency's list).
// A client's own pages link their own manifest instead (name, icon, colour:
// app/(dashboard)/[clientSlug]/manifest.webmanifest).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kaleido",
    short_name: "Kaleido",
    description: "Wyniki Twoich reklam, strony i sklepu w jednym miejscu.",
    lang: "pl",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    // --bg (globals.css): the canvas the first paint lands on.
    background_color: KALEIDO_CANVAS,
    theme_color: KALEIDO_CANVAS,
    // The login screen's brand mark (ink tile, Sparkles, lime dot) as static
    // files: a generated icon route ran a function on every favicon fetch.
    // The maskable one keeps the glyph in the middle 60% Android may crop to.
    icons: KALEIDO_MANIFEST_ICONS,
  };
}

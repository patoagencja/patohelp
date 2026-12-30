import { NextResponse } from "next/server";

import { clientManifest } from "@/lib/branding/manifest";
import { DEMO_BRAND } from "@/lib/demo/brand";
import { DEMO_BRANDING } from "@/lib/demo/branding";

// The public demo's app manifest: the same builder as a real client's
// (app/(dashboard)/[clientSlug]/manifest.webmanifest), fed the fictional
// Mediaspec shop - "Zainstaluj aplikację" on /demo-full installs
// "Mediaspec" with its teal icon. /demo-full is public already. Named
// app.webmanifest because a first-level "manifest.webmanifest" would be
// taken by Next for the static root manifest.
export const dynamic = "force-static";

export function GET() {
  return NextResponse.json(
    clientManifest({
      name: DEMO_BRAND,
      base: "/demo-full",
      shop: true,
      icon: DEMO_BRANDING.appIcon,
      brandColor: DEMO_BRANDING.brandColor,
    }),
    { headers: { "Content-Type": "application/manifest+json; charset=utf-8" } }
  );
}

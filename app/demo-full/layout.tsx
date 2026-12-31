import type { Metadata, Viewport } from "next";
import { Suspense } from "react";

import { DemoLangNote, LangToggle } from "@/components/demo/lang-toggle";
import { AppShell } from "@/components/dashboard/app-shell";
import { LiveStamp } from "@/components/dashboard/auto-refresh";
import { ClientBrandMark } from "@/components/dashboard/client-brand-mark";
import { ClientHeaderBrand } from "@/components/dashboard/client-header-brand";
import { ClientWatermark } from "@/components/dashboard/client-watermark";
import { CommandPalette } from "@/components/dashboard/command-palette";
import { GuidedTour } from "@/components/dashboard/guided-tour";
import { PresentationMode } from "@/components/dashboard/presentation-mode";
import { AlertsBell, HeaderMenu, SearchButton } from "@/components/dashboard/header-menu";
import { getLogoLook } from "@/lib/branding/logo-look-fetch";
import { brandMetadata, clientBrandStyle } from "@/lib/dashboard/branding";
import { countAttentionAlerts } from "@/lib/alerts/current";
import { getDemoAlerts } from "@/lib/demo/alerts";
import { DEMO_BRAND } from "@/lib/demo/brand";
import { DEMO_BRANDING } from "@/lib/demo/branding";
import { getDemoSource } from "@/lib/demo/profile/store";

// Full showcase with working navigation and clickable tabs. Public; the
// numbers are the demo source's (lib/demo/source.ts). Branded exactly the
// way a real client's panel is (logo, colour, "Mediaspec · wyniki", favicon,
// its own installable app), so prospects see what their panel would be.
export const metadata: Metadata = {
  ...brandMetadata({
    name: DEMO_BRAND,
    // Not "manifest.webmanifest": Next reads a file or folder by that name
    // in a first-level segment as the static manifest and links "/".
    manifestPath: "/demo-full/app.webmanifest",
    icon: DEMO_BRANDING.appIcon,
  }),
  description: "Pełny przykładowy dashboard marketingowy (dane demonstracyjne).",
};

export const viewport: Viewport = { themeColor: DEMO_BRANDING.brandColor ?? undefined };

const BASE = "/demo-full";
const OMIT = [`${BASE}/raport`];

export default async function DemoFullLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [src, logoLook] = await Promise.all([getDemoSource(), getLogoLook(DEMO_BRANDING.logoUrl)]);
  return (
    // Same shell and branding path as a real client (logo, brand shades,
    // app icon), demo data. Mirrors app/(dashboard)/[clientSlug]/layout.tsx.
    <AppShell
      style={clientBrandStyle(DEMO_BRANDING.brandColor)}
      branded
      base={BASE}
      isEcommerce
      // No "Sezon" in the demo: the showcase is for every prospect, and
      // /demo-full/sezon redirects to the overview (next.config.mjs).
      isSeasonal={false}
      isAgency={false}
      omit={OMIT}
      // The brand's own corner mark, as on a client's panel. Its icon is a
      // local file the server doesn't fetch, so the inline logo gives it.
      watermark={
        <Suspense fallback={null}>
          <ClientWatermark iconUrl={DEMO_BRANDING.appIcon?.url ?? null} logoUrl={DEMO_BRANDING.logoUrl} />
        </Suspense>
      }
      brand={
        <ClientHeaderBrand
          name={DEMO_BRAND}
          slug="demo-full"
          logoUrl={DEMO_BRANDING.logoUrl}
          logoLook={logoLook}
          appIcon={DEMO_BRANDING.appIcon}
          variant="bar"
        />
      }
      phoneBrand={
        <ClientHeaderBrand
          name={DEMO_BRAND}
          slug="demo-full"
          logoUrl={DEMO_BRANDING.logoUrl}
          logoLook={logoLook}
          appIcon={DEMO_BRANDING.appIcon}
          variant="phone"
        />
      }
      live={<LiveStamp initialStamp={null} demo="Na żywo · dane przykładowe" textClassName="sr-only xl:not-sr-only xl:whitespace-nowrap" />}
      phoneLive={<LiveStamp initialStamp={null} demo="dane przykładowe" className="gap-1.5 text-[11.5px]" textClassName="truncate" />}
      // "Na żywo · dane przykładowe" marks the demo; no extra pill (the bar
      // has no room for it next to PL/EN).
      extras={
        <>
          <div className="hidden xl:block">
            <LangToggle />
          </div>
        </>
      }
      search={<SearchButton />}
      // Same rule as live: Pilne + Ważne from the demo's alerts.
      bell={<AlertsBell href={`${BASE}/alerty`} count={countAttentionAlerts(getDemoAlerts(src))} />}
      presentation={
        <PresentationMode
          className="max-md:w-11 max-md:px-0"
          labelClassName="hidden md:max-xl:inline xl:inline"
          brand={<ClientBrandMark name={DEMO_BRAND} logoUrl={DEMO_BRANDING.logoUrl} look={logoLook} className="h-8 max-w-[12rem]" />}
        />
      }
      menu={<HeaderMenu overviewPath={BASE} isEcommerce isSeasonal={false} omit={OMIT} />}
      overlays={
        <>
          <CommandPalette clientSlug="demo-full" isAgency={false} isEcommerce isSeasonal={false} omit={OMIT} />
          <GuidedTour isAgency={false} overviewPath={BASE} startOnParam />
        </>
      }
      banner={<DemoLangNote />}
      mainClassName="space-y-8 px-4 pb-32 pt-6 sm:px-6 md:pb-12 md:pt-8"
    >
      {children}
    </AppShell>
  );
}

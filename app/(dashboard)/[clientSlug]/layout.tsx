import { formatInTimeZone } from "date-fns-tz";
import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";

import { AppShell } from "@/components/dashboard/app-shell";
import { AskUsGate } from "@/components/dashboard/ask-us/ask-us-gate";
import { AutoRefresh, LiveStamp } from "@/components/dashboard/auto-refresh";
import { AutoSync } from "@/components/dashboard/auto-sync";
import { ClientBrandMark } from "@/components/dashboard/client-brand-mark";
import { ClientHeaderBrand } from "@/components/dashboard/client-header-brand";
import {
  IntegrationHealthBanner,
  preloadIntegrationHealth,
} from "@/components/dashboard/integration-health-banner";
import { ClientSwitcher } from "@/components/dashboard/client-switcher";
import { ClientWatermark } from "@/components/dashboard/client-watermark";
import { CommandPalette } from "@/components/dashboard/command-palette";
import { GuidedTour } from "@/components/dashboard/guided-tour";
import { AlertsBellLive } from "@/components/dashboard/alerts-bell-live";
import { AlertsBell, HeaderMenu, SearchButton } from "@/components/dashboard/header-menu";
import { PresentationMode } from "@/components/dashboard/presentation-mode";
import { RefreshButton } from "@/components/dashboard/refresh-button";
import { Snowfall } from "@/components/dashboard/season/festive";
import { Toaster } from "@/components/ui/toaster";
import { getApprovalsNav } from "@/lib/approvals/load";
import { showApprovalsTab } from "@/lib/approvals/rules";
import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { getLogoLook } from "@/lib/branding/logo-look-fetch";
import { clientManifestPath } from "@/lib/branding/manifest";
import { brandMetadata, clientBrandStyle } from "@/lib/dashboard/branding";
import {
  getClientBySlug,
  getLastSyncAt,
  getViewer,
} from "@/lib/dashboard/context";
import { seasonState } from "@/lib/season/config";
import { coversWigilia } from "@/lib/season/festive";
import { getClientSeason } from "@/lib/season/load";
import { createClient } from "@/lib/supabase/server";

import { getSyncStamp } from "./live-actions";

// The client's own tab title, favicon, home-screen name and app manifest
// ("Sunew · wyniki", their icon, "Zainstaluj aplikację" installs "Sunew").
// Shares the React-cached client read with the layout below.
export async function generateMetadata({ params }: { params: { clientSlug: string } }): Promise<Metadata> {
  const client = await getClientBySlug(params.clientSlug);
  if (!client) return {};
  return brandMetadata({
    name: client.name,
    manifestPath: clientManifestPath(params.clientSlug),
    icon: client.appIcon,
  });
}

// The phone's browser bar / installed app's status bar in the brand colour.
export async function generateViewport({ params }: { params: { clientSlug: string } }): Promise<Viewport> {
  const client = await getClientBySlug(params.clientSlug);
  return client?.brandColor ? { themeColor: client.brandColor } : {};
}

// Server Action: sign out and return to the login screen.
async function signOut() {
  "use server";
  const supabase = createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export default async function ClientDashboardLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { clientSlug: string };
}) {
  // The layout holds back the whole shell (the loading skeleton included), so
  // it waits on as few sequential round trips as possible: the viewer's role
  // (two trips: auth -> users) and the client row (one) run side by side, and
  // whatever needs only the client starts the moment that row is in. The page
  // renders in parallel and shares both lookups (React cache).
  const clientPromise = getClientBySlug(params.clientSlug);
  const [viewer, client, lastSyncAt, clientList, season, logoLook, approvalsNav] = await Promise.all([
    getViewer(),
    clientPromise,
    clientPromise.then((c) => {
      // The health banner streams in after the shell; start its reads now so
      // it lands with the page instead of a couple of round trips later.
      if (c) preloadIntegrationHealth(c.id);
      return c ? getLastSyncAt(c.id) : null;
    }),
    // Agency users get a client switcher in the top bar. Read through RLS,
    // which gives agency users every client (the same rows the service-role
    // read used to return), so it can start right away instead of waiting
    // for the role. Other viewers only see their own row; dropped below.
    createClient()
      .from("clients")
      .select("slug, name")
      .order("name", { ascending: true })
      .then((r) => r.data),
    // Sezon in the nav: one more read that needs only the client id, so it
    // rides alongside the sync stamp. React-cached: the season page reuses it.
    clientPromise.then((c) => (c ? getClientSeason(c.id) : null)),
    // How the logo sits on the glass (a black wordmark turns white on dark):
    // read once per logo URL and cached, so normally no wait at all.
    clientPromise.then((c) => getLogoLook(c?.logoUrl)),
    // "Do akceptacji": pending count for the nav badge (two small counts
    // through RLS, in parallel with the reads above; never throws).
    clientPromise.then((c) => (c ? getApprovalsNav(c.id) : null)),
  ]);
  const isAgency = viewer.isAgency;
  const isEcommerce = client?.clientType === "ecommerce";
  const isSeasonal = season !== null;
  // Christmas-season shops get falling snow while their season runs.
  const seasonNow = season
    ? seasonState(season, formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd"))
    : null;
  const snowing = !!seasonNow && seasonNow.phase === "in" && coversWigilia(seasonNow.current);
  const user = viewer.email ? { email: viewer.email } : null;
  const allClients = isAgency ? clientList : null;
  const checkStamp = getSyncStamp.bind(null, params.clientSlug);
  // The agency always gets the tab (uploads, or the "update the database"
  // note); a client once something was sent to them.
  const approvals =
    approvalsNav && showApprovalsTab({ isAgency, ...approvalsNav }) ? { pending: approvalsNav.pending } : null;

  const clientName = client?.name ?? "Pato";
  const base = `/${params.clientSlug}`;
  const brandMark = (variant: "bar" | "phone") => (
    <ClientHeaderBrand
      name={clientName}
      slug={params.clientSlug}
      logoUrl={client?.logoUrl ?? null}
      logoLook={logoLook}
      appIcon={client?.appIcon ?? null}
      variant={variant}
    />
  );

  return (
    // The client's brand colour (shades for light and dark) and the
    // white-label switch are scoped to their panel.
    <AppShell
      style={clientBrandStyle(client?.brandColor)}
      branded={Boolean(client?.brandColor)}
      whiteLabel={client?.whiteLabel ?? false}
      base={base}
      isEcommerce={isEcommerce}
      isSeasonal={isSeasonal}
      isAgency={isAgency}
      // "Dziś" is in the nav for shops only; on a direct link everyone else
      // still gets its name in the phone header instead of a blank.
      unlistedPages={[
        ...(isEcommerce ? [] : [{ href: `${base}/dzis`, label: "Dziś" }]),
        // A client's direct link before anything was sent still gets a name.
        { href: `${base}/akceptacja`, label: "Do akceptacji" },
      ]}
      approvals={approvals}
      festive={snowing}
      // A branded panel wears the client's own mark in the corner instead
      // of Kaleido's; it streams in, so a first (uncached) read never holds
      // the shell back.
      watermark={
        client?.brandColor ? (
          <Suspense fallback={null}>
            <ClientWatermark iconUrl={client.appIcon?.url ?? null} logoUrl={client.logoUrl} />
          </Suspense>
        ) : undefined
      }
      brand={brandMark("bar")}
      phoneBrand={brandMark("phone")}
      live={
        <LiveStamp
          initialStamp={lastSyncAt}
          // Agency bars carry the client switcher and Odśwież: the dot alone
          // (time in its tooltip) keeps every button inside the bar.
          textClassName={isAgency ? "sr-only" : "sr-only xl:not-sr-only xl:whitespace-nowrap"}
        />
      }
      phoneLive={<LiveStamp initialStamp={lastSyncAt} className="gap-1.5 text-[11.5px]" textClassName="truncate" />}
      extras={
        <>
          {isAgency && allClients && allClients.length > 1 ? (
            <div className="hidden w-40 2xl:block">
              <ClientSwitcher clients={allClients} current={params.clientSlug} />
            </div>
          ) : null}
          {isAgency ? <RefreshButton clientSlug={params.clientSlug} /> : null}
        </>
      }
      search={<SearchButton />}
      bell={
        // Count streams in after the shell; plain bell until then.
        <Suspense fallback={<AlertsBell href={`${base}/alerty`} />}>
          {client ? (
            <AlertsBellLive clientId={client.id} href={`${base}/alerty`} />
          ) : (
            <AlertsBell href={`${base}/alerty`} />
          )}
        </Suspense>
      }
      presentation={
        <PresentationMode
          className={isAgency ? "max-md:w-11 max-md:px-0 xl:w-11 xl:px-0" : "max-md:w-11 max-md:px-0"}
          labelClassName={
            // Agency bars also carry Odśwież (+ the client switcher at 2xl):
            // the word only fits next to them on the widest screens.
            isAgency ? "hidden md:max-xl:inline" : "hidden md:max-xl:inline xl:inline"
          }
          agencyMark={!client?.whiteLabel}
          brand={
            client ? (
              <ClientBrandMark
                name={client.name}
                slug={params.clientSlug}
                logoUrl={client.logoUrl}
                // The show runs on the dark stage (the page switches to the
                // dark theme), so the dark treatment applies by itself.
                look={logoLook}
                className="h-8 max-w-[12rem]"
                fallback={<span className="text-sm font-semibold">{client.name}</span>}
              />
            ) : null
          }
        />
      }
      menu={
        <HeaderMenu
          overviewPath={base}
          // A password link's account has a made-up address: nothing to show.
          email={isShareViewerEmail(user?.email) ? null : user?.email}
          signOut={signOut}
          isEcommerce={isEcommerce}
          isSeasonal={isSeasonal}
          isAgency={isAgency}
          approvals={approvals}
        />
      }
      overlays={
        <>
          {isAgency ? <AutoSync clientSlug={params.clientSlug} /> : null}
          <AutoRefresh initialStamp={lastSyncAt} checkStamp={checkStamp} headless />
          {/* Overlays and shortcuts stay live (⌘K, "/", first-visit tour). */}
          <CommandPalette
            clientSlug={params.clientSlug}
            isAgency={isAgency}
            isEcommerce={isEcommerce}
            isSeasonal={isSeasonal}
            approvals={Boolean(approvals)}
            clients={allClients}
          />
          <GuidedTour isAgency={isAgency} overviewPath={base} />
        </>
      }
      banner={
        client ? (
          // Health checks take a few queries per provider; never hold the
          // page back for them. Hidden on the TV: it's connection
          // housekeeping, not board material.
          <div data-present-hide>
            <Suspense fallback={null}>
              <IntegrationHealthBanner
                clientId={client.id}
                clientSlug={params.clientSlug}
                isAgency={isAgency}
              />
            </Suspense>
          </div>
        ) : null
      }
      // Pages pad themselves (px-4 sm:px-6); phones clear the floating tab bar.
      mainClassName="pb-32 md:pb-12"
      after={
        <>
          {/* Not in `overlays`: the shell renders those inside a hidden div. */}
          {snowing ? <Snowfall /> : null}
          <Toaster />
          {/* "Zapytaj nas": the cards' buttons appear once this streams in. */}
          {client ? (
            <Suspense fallback={null}>
              <AskUsGate clientId={client.id} clientSlug={params.clientSlug} />
            </Suspense>
          ) : null}
        </>
      }
    >
      {children}
    </AppShell>
  );
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cache } from "react";

import { ClientBrandMark } from "@/components/dashboard/client-brand-mark";
import { Card, CardContent } from "@/components/ui/card";
import { Sky } from "@/components/ui/sky";
import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { parseShareToken, shareMetaOf, shareSecretMatches } from "@/lib/auth/share-link";
import { iconSizes } from "@/lib/branding/app-icon";
import { getLogoLook } from "@/lib/branding/logo-look-fetch";
import { appName } from "@/lib/branding/manifest";
import { clientBrandStyle, toBranding, type ClientBranding } from "@/lib/dashboard/branding";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { SharePasswordForm } from "./password-form";

export const dynamic = "force-dynamic";
// The metadata's service-role reads can run before anything here touches
// cookies, and Next 14 would then keep them in its data cache for good - a
// switched-off link would go on showing its client's brand.
export const fetchCache = "force-no-store";

/**
 * Whose panel this link opens - but only once the link's secret matches the
 * one stored on its account. A malformed token or a wrong secret gets
 * nothing, so trying tokens can't reveal which clients exist. The password
 * itself is still checked only on submit (actions.ts); this read just lets
 * the page wear the client's logo and name. React-cached: the metadata and
 * the page share one lookup.
 */
const verifiedLinkBrand = cache(
  async (token: string): Promise<(ClientBranding & { name: string }) | null> => {
    const parsed = parseShareToken(token);
    if (!parsed) return null;
    try {
      const admin = createAdminClient();
      const { data, error } = await admin.auth.admin.getUserById(parsed.userId);
      const account = data?.user;
      const meta = account && isShareViewerEmail(account.email) ? shareMetaOf(account.app_metadata) : null;
      if (error || !meta || !shareSecretMatches(parsed.secret, meta)) return null;
      const { data: client } = await admin.from("clients").select("*").eq("id", meta.client_id).maybeSingle();
      const row = client as Record<string, unknown> | null;
      if (!row || typeof row.name !== "string") return null;
      return { name: appName(row.name), ...toBranding(row) };
    } catch {
      // No branding is a fine answer; the password form still works.
      return null;
    }
  }
);

export async function generateMetadata({ params }: { params: { token: string } }): Promise<Metadata> {
  const brand = await verifiedLinkBrand(params.token);
  const icon = brand?.appIcon;
  return {
    title: brand ? `Panel wyników ${brand.name}` : "Kaleido",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    ...(icon ? { icons: { icon: [{ url: icon.url, type: icon.type, sizes: iconSizes(icon) }] } } : {}),
  };
}

/** "Link z hasłem" (lib/auth/share-link.ts): the password page. */
export default async function ShareLinkPage({ params }: { params: { token: string } }) {
  const parsed = parseShareToken(params.token);

  // Opened again on a device that is already in as this link: no password.
  if (parsed) {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user?.id === parsed.userId) {
      const { data: profile } = await supabase.from("users").select("client_id").eq("id", user.id).maybeSingle();
      const { data: client } = profile?.client_id
        ? await supabase.from("clients").select("slug").eq("id", profile.client_id).maybeSingle()
        : { data: null };
      if (client?.slug) redirect(`/${client.slug}`);
    }
  }

  const brand = parsed ? await verifiedLinkBrand(params.token) : null;
  // fetchCache = "force-no-store" (above) means the logo's cached look isn't
  // read back here: one quick read, the small plate if the host is slow.
  const logoLook = await getLogoLook(brand?.logoUrl, 800);

  return (
    <main
      // The client's whole theme - paper, sky, button, focus ring
      // (globals.css "Client brand").
      data-brand={brand?.brandColor ? "" : undefined}
      style={clientBrandStyle(brand?.brandColor)}
      className="relative isolate flex min-h-screen items-center justify-center bg-background px-4 py-10"
    >
      <Sky />
      <Card className="glass-blur w-full max-w-sm">
        <CardContent className="flex flex-col gap-5 pt-7 sm:pt-8">
          <div>
            {brand ? (
              <>
                {brand.logoUrl ? (
                  <div className="mb-4 flex">
                    <ClientBrandMark
                      name={brand.name}
                      logoUrl={brand.logoUrl}
                      look={logoLook}
                      className="h-8 max-w-[13rem]"
                      fallback={null}
                    />
                  </div>
                ) : brand.appIcon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={brand.appIcon.url}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="mb-4 h-12 w-12 rounded-[14px] object-cover"
                  />
                ) : null}
                <h1 className="text-[22px] font-medium tracking-[-0.03em]">Panel wyników {brand.name}</h1>
              </>
            ) : (
              <>
                <p className="kick">Kaleido</p>
                <h1 className="mt-2 text-[22px] font-medium tracking-[-0.03em]">Twój panel wyników</h1>
              </>
            )}
            <p className="mt-1.5 text-sm text-ink-2">
              {parsed
                ? "Wpisz hasło, które dostałeś od nas razem z linkiem."
                : "Ten link jest niepełny - skopiuj go jeszcze raz w całości."}
            </p>
          </div>
          {parsed ? <SharePasswordForm token={params.token} /> : null}
        </CardContent>
      </Card>
    </main>
  );
}

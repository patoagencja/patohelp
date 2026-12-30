import { LayoutDashboard } from "lucide-react";

import { ClientBrandMark } from "@/components/dashboard/client-brand-mark";
import type { AppIcon } from "@/lib/branding/app-icon";
import type { LogoLook } from "@/lib/branding/logo-look";
import { cn } from "@/lib/utils";

/**
 * The client's mark in the panel's top bar ("bar", md+) and phone header
 * ("phone"), so the panel reads as the client's own tool:
 *
 * - a wordmark logo stands alone, straight on the header glass (no plate),
 *   28 px tall - in step with the 44 px nav pills - and capped in width so a
 *   long wordmark doesn't push the nav; on the dark theme it takes the
 *   treatment its look asks for (a black wordmark turns white);
 * - a square logo (the save found it square: app_icon from "logo") is a
 *   tile next to the name - a lone 32 px square says little;
 * - no logo: the current look - a round tile and the name - with the
 *   client's app icon in the tile when there is one.
 *
 * The phone header has the page name next to the mark, so it shows tiles
 * without the client name - and the app icon first when there is one: a
 * wordmark squeezed to 104 px wide reads worse than the 28 px icon.
 */
export function ClientHeaderBrand({
  name,
  slug,
  logoUrl,
  logoLook,
  appIcon,
  variant,
}: {
  name: string;
  slug: string;
  logoUrl: string | null;
  /** How the logo sits on the glass (getLogoLook); null = unknown. */
  logoLook?: LogoLook | null;
  appIcon: AppIcon | null;
  variant: "bar" | "phone";
}) {
  const bar = variant === "bar";
  const squareLogo = Boolean(logoUrl && appIcon?.from === "logo");
  const tileSize = bar ? "h-8 w-8" : "h-7 w-7";

  const label = bar ? <span className="truncate text-[15px] font-semibold tracking-[-0.02em]">{name}</span> : null;

  const tile = appIcon ? (
    // The icon is the tile: square and full-bleed (home-screen icons are).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={appIcon.url}
      alt={bar ? "" : name}
      referrerPolicy="no-referrer"
      decoding="async"
      width={32}
      height={32}
      className={cn(tileSize, "shrink-0 rounded-[10px] object-cover")}
    />
  ) : (
    <span
      className={cn(tileSize, "flex shrink-0 items-center justify-center rounded-full bg-anchor text-anchor-foreground")}
      aria-hidden={bar ? true : undefined}
    >
      <LayoutDashboard className={bar ? "h-4 w-4" : "h-3.5 w-3.5"} />
    </span>
  );

  const fallback = (
    <span className="flex min-w-0 items-center gap-2.5">
      {tile}
      {label}
    </span>
  );

  if (!bar && appIcon) return tile;

  if (squareLogo) {
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        <ClientBrandMark
          name={name}
          slug={slug}
          logoUrl={logoUrl}
          look={logoLook}
          className={cn(tileSize, "rounded-[8px] object-cover")}
          fallback={tile}
        />
        {label}
      </span>
    );
  }

  return (
    <ClientBrandMark
      name={name}
      slug={slug}
      logoUrl={logoUrl}
      look={logoLook}
      // Built-in SVG wordmarks are drawn tight; uploaded files usually carry
      // a little padding, hence the extra 4 px.
      className={
        bar
          ? "h-6 max-w-[11rem] text-foreground [&:is(img)]:h-7"
          : "h-5 max-w-[6.5rem] text-foreground [&:is(img)]:h-6"
      }
      fallback={fallback}
    />
  );
}

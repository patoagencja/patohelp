"use client";

import { useEffect, useRef, useState } from "react";

import { clientLogo } from "@/components/dashboard/client-logo";
import { logoTreatment, type DarkTreatment, type LightTreatment, type LogoLook } from "@/lib/branding/logo-look";
import { cn } from "@/lib/utils";

/** "DRE Sp. z o.o." -> "DS"; used when there is no logo of any kind. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase() || "?";
}

// The logo's treatment per theme (lib/branding/logo-look.ts) as filters on
// the image itself - no plate: a black wordmark turns white on the dark
// glass, a white one dark on the light glass, a colourful one that would
// vanish is inverted with its hues kept, a logo on its own white box is
// inverted so the box melts into the dark glass.
const LIGHT: Record<LightTreatment, string> = {
  none: "",
  darken: "brightness-0",
  invert: "invert hue-rotate-180",
};
const DARK: Record<DarkTreatment, string> = {
  none: "",
  white: "brightness-0 invert",
  invert: "invert hue-rotate-180",
  box: "invert-[.86] hue-rotate-180",
  plate: "",
};
// Theme-following versions (complete class names, for Tailwind).
const LIGHT_AUTO: Record<LightTreatment, string> = {
  none: "",
  darken: "brightness-0 dark:brightness-100",
  invert: "invert hue-rotate-180 dark:invert-0 dark:hue-rotate-0",
};
const DARK_AUTO: Record<DarkTreatment, string> = {
  none: "",
  white: "dark:brightness-0 dark:invert",
  invert: "dark:invert dark:hue-rotate-180",
  box: "dark:invert-[.86] dark:hue-rotate-180",
  plate: "",
};

/**
 * The client's mark wherever their name heads a screen or a page: their own
 * uploaded logo (clients.logo_url) first, then the hard-coded SVG wordmark for
 * known slugs, then `fallback` (or initials). A broken or blocked logo URL
 * must never leave an empty box in front of a board, hence the onError
 * fallback rather than trusting the URL.
 *
 * `className` sizes the logo (e.g. "h-7 max-w-[11rem]"); the image keeps its
 * aspect ratio, and its box is reserved before it loads (the analysed size
 * as width / height attributes, or a fixed box when unknown) so nothing
 * moves when it arrives.
 *
 * `look` is how the logo was classified (getLogoLook, server-side, cached);
 * `mode` follows the page's theme ("auto") or forces one look ("light" /
 * "dark": the settings preview, the always-dark stage). Only an unknown logo
 * gets the small plate on dark - a pill as tall as the nav, translucent.
 */
export function ClientBrandMark({
  name,
  slug,
  logoUrl,
  className,
  fallback,
  look,
  mode = "auto",
}: {
  name: string;
  slug?: string;
  logoUrl?: string | null;
  className?: string;
  /** Shown when neither an uploaded nor a built-in logo exists. */
  fallback?: React.ReactNode;
  look?: LogoLook | null;
  mode?: "auto" | "light" | "dark";
}) {
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    // A new URL (settings preview, client switch) deserves a fresh attempt.
    setFailed(false);
    // The server-rendered <img> may have failed before hydration attached
    // onError; decode() rejects for an image that is already broken.
    const img = imgRef.current;
    if (img?.complete) img.decode().catch(() => setFailed(true));
  }, [logoUrl]);

  if (logoUrl && !failed) {
    const t = logoTreatment(look);
    const filters =
      mode === "light"
        ? LIGHT[t.light]
        : mode === "dark"
          ? DARK[t.dark]
          : t.light === "invert" && t.dark === "invert"
            ? "invert hue-rotate-180"
            : cn(LIGHT_AUTO[t.light], DARK_AUTO[t.dark]);
    const sized = Boolean(look?.width && look?.height);
    const img = (
      // External, arbitrary host: next/image would need every client's CDN
      // whitelisted in next.config.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={imgRef}
        src={logoUrl}
        alt={name}
        referrerPolicy="no-referrer"
        decoding="async"
        width={sized ? Math.round(look!.width!) : undefined}
        height={sized ? Math.round(look!.height!) : undefined}
        onError={() => setFailed(true)}
        className={cn(
          "block w-auto max-w-full object-contain",
          // Unknown proportions: a fixed box, the logo at its start.
          !sized && "aspect-[4/1] object-left",
          filters,
          className
        )}
      />
    );
    const plate = t.dark === "plate" && mode !== "light";
    if (!plate) return img;
    return (
      <span
        className={cn(
          "inline-flex min-w-0 max-w-full shrink-0 items-center rounded-full",
          mode === "dark"
            ? "bg-anchor/90 px-3 py-2 [color-scheme:light]"
            : "dark:bg-anchor/90 dark:px-3 dark:py-2 dark:[color-scheme:light]"
        )}
      >
        {img}
      </span>
    );
  }

  const Logo = slug ? clientLogo(slug) : null;
  if (Logo) return <Logo className={cn("w-auto", className)} />;
  if (fallback !== undefined) return <>{fallback}</>;
  return (
    <span
      role="img"
      aria-label={name}
      className={cn(
        "inline-flex aspect-square items-center justify-center rounded-lg bg-primary px-1 text-xs font-bold text-primary-foreground",
        className
      )}
    >
      {initials(name)}
    </span>
  );
}

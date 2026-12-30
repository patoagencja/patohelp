"use client";

import { useEffect, useRef, useState } from "react";

import { clientLogo } from "@/components/dashboard/client-logo";
import { cn } from "@/lib/utils";

/** "DRE Sp. z o.o." -> "DS"; used when there is no logo of any kind. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase() || "?";
}

/**
 * The client's mark wherever their name heads a screen or a page: their own
 * uploaded logo (clients.logo_url) first, then the hard-coded SVG wordmark for
 * known slugs, then `fallback` (or initials). A broken or blocked logo URL
 * must never leave an empty box in front of a board, hence the onError
 * fallback rather than trusting the URL.
 *
 * `className` sizes the logo (e.g. "h-6"); the image keeps its aspect ratio.
 *
 * `plate`: uploaded logos are nearly always drawn for a white page - dark
 * ink that vanishes on the dark theme or the presentation stage. "dark" puts
 * them on a small white plate in the dark theme only (the light glass needs
 * none); "always" on every background (the dark presentation stage). The
 * plate also asks the image for its light colour scheme, so a logo SVG that
 * adapts to dark mode keeps its dark-on-white variant there.
 */
export function ClientBrandMark({
  name,
  slug,
  logoUrl,
  className,
  fallback,
  plate,
}: {
  name: string;
  slug?: string;
  logoUrl?: string | null;
  className?: string;
  /** Shown when neither an uploaded nor a built-in logo exists. */
  fallback?: React.ReactNode;
  plate?: "dark" | "always";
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
        onError={() => setFailed(true)}
        className={cn(
          "block w-auto max-w-full object-contain",
          // Without a plate, a faint light halo keeps dark ink readable on
          // the dark theme without boxing logos made for dark.
          !plate && "dark:drop-shadow-[0_0_1.5px_hsl(var(--foreground)/0.55)]",
          className
        )}
      />
    );
    if (!plate) return img;
    return (
      <span
        className={cn(
          "inline-flex min-w-0 max-w-full shrink-0 items-center rounded-[10px]",
          plate === "always"
            ? "bg-white px-2 py-1 shadow-sm [color-scheme:light]"
            : "dark:bg-white dark:px-2 dark:py-1 dark:shadow-sm dark:[color-scheme:light]"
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

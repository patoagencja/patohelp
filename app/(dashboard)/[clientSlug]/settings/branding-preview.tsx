"use client";

import { useEffect, useState } from "react";
import { MonitorPlay, X } from "lucide-react";

import { ClientBrandMark } from "@/components/dashboard/client-brand-mark";
import type { LogoLook } from "@/lib/branding/logo-look";
import { brandCssVariables } from "@/lib/branding/palette";
import { cn } from "@/lib/utils";

/** Kaleido's own tab icon (public/icons), shown when the client has none. */
const KALEIDO_TAB_ICON = "/icons/icon-192.png";

export type IconCheck = { state: "loading" } | { state: "ok" } | { state: "bad"; reason: string } | { state: "none" };

/**
 * A quick, in-browser guess at what the save will decide about the app icon
 * (the server reads the real file on save): square, and at least 144 px for
 * a raster image. Only for the preview and the hint under the fields.
 */
export function useIconCheck(url: string | null): IconCheck {
  const [check, setCheck] = useState<IconCheck>({ state: url ? "loading" : "none" });
  useEffect(() => {
    if (!url) {
      setCheck({ state: "none" });
      return;
    }
    setCheck({ state: "loading" });
    let live = true;
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.onload = () => {
      if (!live) return;
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const svg = /\.svgz?(\?|#|$)/i.test(url);
      if (!w || !h) setCheck({ state: "bad", reason: "Nie da się odczytać wymiarów obrazka." });
      else if (Math.abs(w - h) > Math.max(w, h) * 0.01) setCheck({ state: "bad", reason: `nie jest kwadratowy (${w}×${h} px)` });
      else if (!svg && w < 144) setCheck({ state: "bad", reason: `jest za mały (${w}×${h} px, potrzeba min. 144)` });
      else setCheck({ state: "ok" });
    };
    img.onerror = () => live && setCheck({ state: "bad", reason: "nie wczytuje się" });
    img.src = url;
    return () => {
      live = false;
    };
  }, [url]);
  return check;
}

function Sample({
  mode,
  clientName,
  logoUrl,
  logoLook,
  tabIcon,
  color,
  whiteLabel,
}: {
  mode: "light" | "dark";
  clientName: string;
  logoUrl: string | null;
  logoLook: LogoLook | null;
  tabIcon: string;
  color: string | null;
  whiteLabel: boolean;
}) {
  const vars = brandCssVariables(color);
  const branded = Boolean(vars);
  const light = mode === "light";
  // A branded sample carries the whole brand theme for its mode (data-brand
  // + data-brand-mode re-point every token, whatever the page's theme), so
  // it paints with the real tokens. Kaleido's own light sample can't borrow
  // them (the page may be dark): plain palette classes; its dark one
  // re-scopes the real dark tokens with the `dark` class.
  const kaleidoLight = !branded && light;
  const pill = kaleidoLight ? "bg-zinc-900 text-white" : "bg-anchor text-anchor-foreground";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">{light ? "Tryb jasny" : "Tryb ciemny"}</span>
      <div
        data-brand={branded ? "" : undefined}
        data-brand-mode={mode}
        style={vars ?? undefined}
        className={cn(
          "flex min-w-0 flex-col gap-3 rounded-2xl border p-3",
          kaleidoLight
            ? "border-black/10 bg-stone-100 text-zinc-900"
            : cn("border-hairline bg-background text-foreground", !light && "dark")
        )}
      >
        {/* Browser tab: favicon + title, as the client sees it. */}
        <div className={cn("flex min-w-0 items-center gap-2 self-start rounded-t-lg px-2.5 py-1.5 text-xs", kaleidoLight ? "bg-white" : "bg-card")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={tabIcon} alt="" referrerPolicy="no-referrer" className="h-4 w-4 shrink-0 rounded-[3px] object-cover" />
          <span className="max-w-[11rem] truncate">{clientName} · wyniki</span>
          <X className="h-3 w-3 shrink-0 opacity-50" aria-hidden />
        </div>

        {/* The top bar: logo and the section pill (with the brand dot). */}
        <div className={cn("flex min-w-0 items-center gap-2 rounded-full p-1.5 pl-3", kaleidoLight ? "bg-white/90 shadow-sm" : "bg-card shadow-sm")}>
          <span className="flex min-w-0 shrink items-center">
            <ClientBrandMark
              name={clientName}
              logoUrl={logoUrl}
              look={logoLook}
              mode={mode}
              className="h-6 max-w-[7rem]"
              fallback={<span className="truncate text-xs font-semibold">{clientName}</span>}
            />
          </span>
          <span className={cn("ml-auto flex shrink-0 items-center gap-0.5 rounded-full p-0.5 text-[11px]", kaleidoLight ? "bg-black/5" : "bg-chip")}>
            <span className={cn("relative rounded-full px-2.5 py-1 font-medium", pill)}>
              Przegląd
              {branded ? (
                <span aria-hidden className="absolute bottom-[2px] left-1/2 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-anchor-dot" />
              ) : null}
            </span>
            <span className={cn("px-2 py-1", kaleidoLight ? "text-zinc-600" : "text-ink-2")}>Reklamy</span>
          </span>
        </div>

        {/* A primary button, a focus ring and the main chart line. */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium", pill)}>
            <MonitorPlay className="h-3.5 w-3.5" aria-hidden />
            Prezentuj
          </span>
          <span
            className={cn(
              "inline-flex h-8 items-center rounded-full px-3 text-xs ring-2 ring-offset-2",
              kaleidoLight ? "bg-white ring-lime-700 ring-offset-stone-100" : "bg-card ring-ring ring-offset-background"
            )}
          >
            Fokus
          </span>
          <svg viewBox="0 0 80 24" className="ml-auto h-6 w-20 shrink-0" aria-hidden fill="none" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
            <path
              d="M2 18 14 14 26 16 38 8 50 11 62 5 78 7"
              className={kaleidoLight ? "stroke-lime-600" : branded ? "stroke-[hsl(var(--lime-line))]" : "stroke-lime-300"}
            />
          </svg>
        </div>

        {!whiteLabel ? (
          <p className={cn("text-[10.5px]", kaleidoLight ? "text-zinc-500" : "text-ink-3")}>Przygotowane przez pato</p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * "Wygląd panelu" live preview: the client's tab, top bar, a primary button,
 * the focus ring and the chart line, in the light and the dark theme - the
 * same palette maths (lib/branding/palette.ts) and CSS rules the panel uses.
 */
export function BrandingPreview({
  clientName,
  logoUrl,
  logoLook,
  tabIcon,
  color,
  whiteLabel,
}: {
  clientName: string;
  logoUrl: string | null;
  /** How the logo sits on each theme (the server's read of the file). */
  logoLook: LogoLook | null;
  /** The favicon the save is expected to produce (or Kaleido's). */
  tabIcon: string | null;
  color: string | null;
  whiteLabel: boolean;
}) {
  const icon = tabIcon ?? KALEIDO_TAB_ICON;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Sample mode="light" clientName={clientName} logoUrl={logoUrl} logoLook={logoLook} tabIcon={icon} color={color} whiteLabel={whiteLabel} />
      <Sample mode="dark" clientName={clientName} logoUrl={logoUrl} logoLook={logoLook} tabIcon={icon} color={color} whiteLabel={whiteLabel} />
    </div>
  );
}

import type { CSSProperties } from "react";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";

import { iconSizes, parseAppIcon, type AppIcon } from "@/lib/branding/app-icon";
import { KALEIDO_APPLE_ICON, appName } from "@/lib/branding/manifest";
import { brandCssVariables } from "@/lib/branding/palette";

// "Panel w barwach klienta" (migrations 0031, 0048): the client's own logo,
// brand colour and app icon, and the white-label switch. All of it is client
// data, not design tokens - the colour only ever reaches the UI through CSS
// variables (`--client-accent` and the palette triplets read by the "Client
// brand" rules in globals.css), never as a class or an inline hex.
//
// Everything here re-validates what comes out of the DB: the values land in
// an <img src>, a <link href>, a manifest and a style attribute, so the DB
// check constraints are not the only line of defence (older rows, a
// constraint dropped by hand, the demo).

export const LOGO_URL_MAX = 500;
export const BRAND_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface ClientBranding {
  logoUrl: string | null;
  brandColor: string | null;
  /** Checked square icon for the tab and the phone (0048); null = Kaleido's. */
  appIcon: AppIcon | null;
  /** Hide the agency's "Przygotowane przez" mark (0048). */
  whiteLabel: boolean;
}

export const NO_BRANDING: ClientBranding = { logoUrl: null, brandColor: null, appIcon: null, whiteLabel: false };

/** Where the native colour picker opens when no colour is set yet (an
 *  <input type="color"> can't be empty). Our indigo primary, as hex. */
export const BRAND_COLOR_PICKER_START = "#4f46e5";

/** An https URL we are willing to put in <img src>, or null. */
export function safeLogoUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v.length > LOGO_URL_MAX || /\s/.test(v)) return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

/** A strict #rrggbb colour (lower-cased), or null. */
export function safeBrandColor(value: unknown): string | null {
  return typeof value === "string" && BRAND_COLOR_RE.test(value.trim())
    ? value.trim().toLowerCase()
    : null;
}

export function toBranding(
  row: { logo_url?: unknown; brand_color?: unknown; app_icon?: unknown; white_label?: unknown } | null
): ClientBranding {
  return row
    ? {
        logoUrl: safeLogoUrl(row.logo_url),
        brandColor: safeBrandColor(row.brand_color),
        appIcon: parseAppIcon(row.app_icon),
        whiteLabel: row.white_label === true,
      }
    : NO_BRANDING;
}

/**
 * Branding for one client. `available: false` means migration 0031 has not
 * been run, `iconAvailable: false` the same for 0048 - callers then keep the
 * default look (or say which migration to run) instead of failing the page
 * or the e-mail. select("*") so a missing column never errors the read.
 */
export async function getClientBranding(
  supabase: SupabaseClient,
  clientId: string
): Promise<ClientBranding & { available: boolean; iconAvailable: boolean }> {
  const { data, error } = await supabase.from("clients").select("*").eq("id", clientId).maybeSingle();
  if (error || !data) return { ...NO_BRANDING, available: false, iconAvailable: false };
  const row = data as Record<string, unknown>;
  return { ...toBranding(row), available: "logo_url" in row, iconAvailable: "app_icon" in row };
}

/**
 * Style for the wrapper that scopes the accent: sets `--client-accent` only
 * when a valid colour exists, so everything else falls back to the primary
 * colour (the token's own fallback).
 */
export function clientAccentStyle(brandColor: string | null | undefined): CSSProperties | undefined {
  const color = safeBrandColor(brandColor);
  return color ? ({ "--client-accent": color } as CSSProperties) : undefined;
}

/**
 * The whole brand for a wrapper: `--client-accent` plus the readable light /
 * dark shades (lib/branding/palette.ts). Pair it with the `data-brand`
 * attribute - the globals.css rules that use the shades only apply there.
 * Undefined without a valid colour: Kaleido's own look.
 */
export function clientBrandStyle(brandColor: string | null | undefined): CSSProperties | undefined {
  const vars = brandCssVariables(safeBrandColor(brandColor));
  return vars ? (vars as CSSProperties) : undefined;
}

/** "Sunew · wyniki": the tab title of a client's panel. */
export function clientTitle(name: string): string {
  return `${appName(name)} · wyniki`;
}

/**
 * Tab title, favicon, home-screen name and manifest link for a client's
 * panel (the client layout's generateMetadata, and the demo). Without an app
 * icon `icons` stays out, so Kaleido's file icons (app/icon.png,
 * app/apple-icon.png) apply.
 */
export function brandMetadata(input: { name: string; manifestPath: string; icon: AppIcon | null }): Metadata {
  const name = appName(input.name);
  const { icon } = input;
  // iOS home screens take PNG only; an SVG / WebP icon keeps Kaleido's there.
  const applePng = icon?.type === "image/png";
  return {
    title: clientTitle(name),
    applicationName: name,
    appleWebApp: { capable: true, title: name, statusBarStyle: "default" },
    manifest: input.manifestPath,
    ...(icon
      ? {
          icons: {
            icon: [{ url: icon.url, type: icon.type, sizes: iconSizes(icon) }],
            apple: [applePng ? { url: icon.url, sizes: iconSizes(icon) } : { url: KALEIDO_APPLE_ICON }],
          },
        }
      : {}),
  };
}

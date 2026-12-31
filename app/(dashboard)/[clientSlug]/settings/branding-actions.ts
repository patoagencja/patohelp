"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { appIconFrom, appIconProblem, parseAppIcon, type AppIcon } from "@/lib/branding/app-icon";
import { refreshBrandMark } from "@/lib/branding/brand-mark-fetch";
import { BrandingFetchError, fetchBrandingFromWebsite, fetchImageInfo } from "@/lib/branding/fetch";
import type { LogoLook } from "@/lib/branding/logo-look";
import { previewLogoLook, refreshLogoLook } from "@/lib/branding/logo-look-fetch";
import type { ColorCandidate, LogoCandidate } from "@/lib/branding/parse";
import { URL_PROBLEM_MESSAGE, WEBSITE_URL_MAX, parseWebsiteUrl } from "@/lib/branding/website";
import { BRAND_COLOR_RE, LOGO_URL_MAX, safeLogoUrl } from "@/lib/dashboard/branding";
import { validateClientName } from "@/lib/clients/name";
import { requireAgencyClientAccess } from "@/lib/integrations/guard";
import { createAdminClient } from "@/lib/supabase/admin";

// Empty string = "no custom value" (reset to the default look). https only:
// the value lands in <img src>, <link href> and the public manifest.
const HttpsUrl = (what: string) =>
  z
    .string()
    .trim()
    .max(LOGO_URL_MAX, `${what}: link może mieć maksymalnie ${LOGO_URL_MAX} znaków.`)
    .refine((v) => v === "" || safeLogoUrl(v) !== null, {
      message: `${what}: wklej pełny link zaczynający się od https://`,
    })
    .transform((v) => (v === "" ? null : safeLogoUrl(v)));

const BrandColor = z
  .string()
  .trim()
  .refine((v) => v === "" || BRAND_COLOR_RE.test(v), {
    message: "Kolor podaj w formacie #RRGGBB, np. #1E40AF.",
  })
  .transform((v) => (v === "" ? null : v.toLowerCase()));

const Input = z.object({
  clientSlug: z.string().min(1).max(100),
  logoUrl: HttpsUrl("Logo"),
  iconUrl: HttpsUrl("Ikona"),
  brandColor: BrandColor,
  // Omitted = leave the switch as it is (the website fetch's quick save).
  whiteLabel: z.boolean().optional(),
});

export type BrandingResult =
  | {
      ok: true;
      /** Polish, for a second toast (e.g. "the logo can't be the app icon"). */
      notes: string[];
      /** What the tab and the phone show now; null = Kaleido's icons. */
      appIcon: AppIcon | null;
      /** How the saved logo sits on the header (null: unknown / no logo). */
      logoLook: LogoLook | null;
    }
  | { ok: false; error: string };

const isMissingColumn = (code: string | undefined) => code === "42703" || code === "PGRST204";

/**
 * Save the client's look (agency only): logo, optional separate app icon,
 * brand colour and the white-label switch, always together, so a reset is
 * just saving empty values.
 *
 * The app icon is checked here, once: the image is fetched (SSRF-safe, like
 * the website fetch) and its real format and size read, because a manifest
 * that promises a square PNG and serves a wide wordmark makes Chrome refuse
 * to install the app. A separate icon must pass; a logo that happens to be
 * square becomes the icon too; anything else keeps Kaleido's icons.
 */
export async function saveClientBranding(input: {
  clientSlug: string;
  logoUrl: string;
  iconUrl?: string;
  brandColor: string;
  whiteLabel?: boolean;
}): Promise<BrandingResult> {
  const parsed = Input.safeParse({ ...input, iconUrl: input.iconUrl ?? "" });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Nieprawidłowe dane." };
  }
  const { clientSlug, logoUrl, iconUrl, brandColor, whiteLabel } = parsed.data;

  const access = await requireAgencyClientAccess(clientSlug);
  if (!access.ok) return { ok: false, error: "Brak uprawnień do tego klienta." };

  // clients only has a SELECT policy (0002), so writes go through the
  // service role - and only after the agency guard above.
  const admin = createAdminClient();

  // An icon already checked for this very URL is kept as it is: changing
  // only the colour must not fail because the icon's host now blocks bots.
  const { data: current } = await admin.from("clients").select("*").eq("id", access.clientId).maybeSingle();
  const stored = parseAppIcon((current as { app_icon?: unknown } | null)?.app_icon);
  const notes: string[] = [];
  let appIcon: AppIcon | null = null;
  if (iconUrl) {
    if (stored?.from === "icon" && stored.url === iconUrl) appIcon = stored;
    else {
      const info = await fetchImageInfo(iconUrl);
      const problem = appIconProblem(info);
      if (problem) return { ok: false, error: `Ikona: ${problem}` };
      appIcon = appIconFrom(iconUrl, info, "icon");
    }
  } else if (logoUrl) {
    appIcon =
      stored?.from === "logo" && stored.url === logoUrl
        ? stored
        : appIconFrom(logoUrl, await fetchImageInfo(logoUrl), "logo");
    if (!appIcon) {
      notes.push(
        "Logo nie nadaje się na ikonę karty i aplikacji na telefonie (potrzebny kwadrat PNG, WebP albo SVG, min. 144 px) - zostaje ikona Kaleido. Możesz wkleić osobną ikonę."
      );
    }
  }

  let { error } = await admin
    .from("clients")
    .update({
      logo_url: logoUrl,
      brand_color: brandColor,
      app_icon: appIcon,
      ...(whiteLabel === undefined ? {} : { white_label: whiteLabel }),
    })
    .eq("id", access.clientId);
  if (error && isMissingColumn(error.code)) {
    // Migration 0048 not run yet: the logo and the colour still save.
    ({ error } = await admin
      .from("clients")
      .update({ logo_url: logoUrl, brand_color: brandColor })
      .eq("id", access.clientId));
    if (!error) {
      appIcon = null;
      notes.push("Ikona i white label zapiszą się po uruchomieniu w Supabase migracji 0048_client_app_icon_white_label.sql.");
    }
  }
  if (error) {
    // Missing column (Postgres 42703 / PostgREST schema cache PGRST204):
    // migration 0031 hasn't been run yet.
    return {
      ok: false,
      error:
        error.code === "42703" || error.code === "PGRST204"
          ? "Najpierw uruchom w Supabase migrację 0031_client_branding.sql."
          : error.code === "23514"
            ? "Baza odrzuciła wartość - sprawdź link (https) i kolor (#RRGGBB)."
            : "Nie udało się zapisać. Spróbuj ponownie.",
    };
  }

  // Read the logo (and the icon behind the corner watermark) once now - a
  // new file may sit behind the same URL - so the client's next visit finds
  // both answers cached instead of fetching them.
  const [logoLook] = await Promise.all([
    refreshLogoLook(logoUrl),
    brandColor ? refreshBrandMark(appIcon?.url ?? null, logoUrl) : null,
  ]);

  // The logo, colour and icon sit in the shared layout of every client page.
  revalidatePath(`/${clientSlug}`, "layout");
  return { ok: true, notes, appIcon, logoLook };
}

/**
 * "Nazwa klienta" (agency only): the display name in the header, the tab
 * title, the installed app, the switcher and the e-mails. The slug - and so
 * every URL - stays as it is.
 */
export async function saveClientName(input: {
  clientSlug: string;
  name: string;
}): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const slug = z.string().min(1).max(100).safeParse(input.clientSlug);
  if (!slug.success) return { ok: false, error: "Nieprawidłowe dane." };
  const name = validateClientName(input.name);
  if (!name.ok) return name;

  const access = await requireAgencyClientAccess(slug.data);
  if (!access.ok) return { ok: false, error: "Brak uprawnień do tego klienta." };

  // clients only has a SELECT policy (0002): the write goes through the
  // service role, after the agency guard above.
  const { error } = await createAdminClient().from("clients").update({ name: name.name }).eq("id", access.clientId);
  if (error) return { ok: false, error: "Nie udało się zapisać nazwy. Spróbuj ponownie." };

  // The name is in the client's layout (header, tab title, manifest) and on
  // the agency's client list.
  revalidatePath(`/${access.clientSlug}`, "layout");
  revalidatePath("/clients");
  return { ok: true, name: name.name };
}

/**
 * The settings preview's question "how will this logo sit on the dark
 * header?" for a URL being typed (agency only; one SSRF-safe read, nothing
 * stored). Null when it can't be read - the panel then uses the small plate.
 */
export async function checkLogoLook(input: { clientSlug: string; logoUrl: string }): Promise<LogoLook | null> {
  const slug = z.string().min(1).max(100).safeParse(input.clientSlug);
  const url = safeLogoUrl(input.logoUrl);
  if (!slug.success || !url) return null;
  const access = await requireAgencyClientAccess(slug.data);
  if (!access.ok) return null;
  return previewLogoLook(url);
}

/**
 * "Przywróć wygląd Kaleido": no logo, no colour, Kaleido's icons and the
 * agency mark back (agency only). The website address stays - the site
 * guard watches it.
 */
export async function resetClientBranding(input: { clientSlug: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const slug = z.string().min(1).max(100).safeParse(input.clientSlug);
  if (!slug.success) return { ok: false, error: "Nieprawidłowe dane." };
  const access = await requireAgencyClientAccess(slug.data);
  if (!access.ok) return { ok: false, error: "Brak uprawnień do tego klienta." };

  const admin = createAdminClient();
  let { error } = await admin
    .from("clients")
    .update({ logo_url: null, brand_color: null, app_icon: null, white_label: false })
    .eq("id", access.clientId);
  if (error && isMissingColumn(error.code)) {
    ({ error } = await admin.from("clients").update({ logo_url: null, brand_color: null }).eq("id", access.clientId));
  }
  if (error) return { ok: false, error: "Nie udało się przywrócić wyglądu. Spróbuj ponownie." };
  revalidatePath(`/${access.clientSlug}`, "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// "Pobierz ze strony": fetch the client's website and PROPOSE a logo and a
// colour. Nothing branding-related is written here - the agency user picks
// from the preview and saves through saveClientBranding above.

const PreviewInput = z.object({
  clientSlug: z.string().min(1).max(100),
  websiteUrl: z
    .string()
    .trim()
    .min(1, "Wpisz adres strony klienta.")
    .max(WEBSITE_URL_MAX, `Adres może mieć maksymalnie ${WEBSITE_URL_MAX} znaków.`),
});

export interface BrandingPreview {
  /** Normalised URL that was fetched (and remembered, see websiteSaved). */
  websiteUrl: string;
  /** False before migration 0032 - the preview still works, the URL isn't kept. */
  websiteSaved: boolean;
  siteName: string | null;
  finalUrl: string;
  notes: string[];
  logoCandidates: Array<Pick<LogoCandidate, "url" | "kind" | "confidence" | "label" | "size">>;
  colorCandidates: Array<Pick<ColorCandidate, "color" | "source" | "label">>;
}

export type BrandingPreviewResult = { ok: true; preview: BrandingPreview } | { ok: false; error: string };

/** Remember the website for next time and for the bulk fill on /clients. */
async function saveWebsiteUrl(clientId: string, websiteUrl: string): Promise<boolean> {
  const { error } = await createAdminClient()
    .from("clients")
    .update({ website_url: websiteUrl })
    .eq("id", clientId);
  // 42703 / PGRST204: migration 0032 not run yet - not worth failing over.
  return !error;
}

export async function fetchBrandingPreview(input: {
  clientSlug: string;
  websiteUrl: string;
}): Promise<BrandingPreviewResult> {
  const parsed = PreviewInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Nieprawidłowe dane." };
  }
  const website = parseWebsiteUrl(parsed.data.websiteUrl);
  if (!website.ok) return { ok: false, error: URL_PROBLEM_MESSAGE[website.problem] };

  // The fetch is an outbound request to a user-typed host: agency only.
  const access = await requireAgencyClientAccess(parsed.data.clientSlug);
  if (!access.ok) return { ok: false, error: "Brak uprawnień do tego klienta." };

  try {
    const result = await fetchBrandingFromWebsite(website.url);
    const websiteSaved = await saveWebsiteUrl(access.clientId, website.url);
    if (websiteSaved) revalidatePath(`/${access.clientSlug}/settings`);
    return {
      ok: true,
      preview: {
        websiteUrl: website.url,
        websiteSaved,
        siteName: result.siteName,
        finalUrl: result.finalUrl,
        notes: result.notes,
        logoCandidates: result.logoCandidates.map(({ url, kind, confidence, label, size }) => ({
          url,
          kind,
          confidence,
          label,
          size,
        })),
        colorCandidates: result.colorCandidates.map(({ color, source, label }) => ({ color, source, label })),
      },
    };
  } catch (err) {
    if (err instanceof BrandingFetchError) {
      // The site exists but misbehaved (timeout, 403, bad TLS): the address
      // is probably right, keep it so the next try doesn't need retyping.
      if (!["invalid_url", "blocked_host", "dns"].includes(err.code)) {
        await saveWebsiteUrl(access.clientId, website.url);
      }
      return { ok: false, error: err.message };
    }
    console.error("[branding] fetchBrandingPreview failed", err);
    return { ok: false, error: "Nie udało się pobrać strony. Spróbuj ponownie." };
  }
}

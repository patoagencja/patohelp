"use client";

import { useEffect, useState, useTransition } from "react";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { SiteLine } from "@/lib/alerts/site-guard";
import type { AppIcon } from "@/lib/branding/app-icon";
import { brandPalette } from "@/lib/branding/palette";
import {
  BRAND_COLOR_PICKER_START,
  BRAND_COLOR_RE,
  LOGO_URL_MAX,
  clientAccentStyle,
  safeLogoUrl,
} from "@/lib/dashboard/branding";
import { cn } from "@/lib/utils";

import { resetClientBranding, saveClientBranding } from "./branding-actions";
import { BrandingPreview, useIconCheck } from "./branding-preview";
import { BrandingWebsiteFetch, announceBrandingResult } from "./branding-website-fetch";
import { CHECKBOX_CLASS, FIELD_CLASS } from "./form-styles";
import { SettingsHeading } from "./settings-heading";

const ICON_SOURCE: Record<AppIcon["from"], string> = {
  icon: "z osobnej ikony",
  logo: "z logo (jest kwadratowe)",
};

/**
 * "Wygląd panelu" (agency only): the client's logo, app icon and brand
 * colour, and the white-label switch - so the panel, its browser tab, the
 * installed phone app, the PDF, the board link and the e-mails look like
 * the client's own tool. Rendered only inside the settings page, which
 * already requires requireAgencyClientAccess; the actions re-check it.
 */
export function BrandingSettingsSection({
  clientSlug,
  clientName,
  available,
  iconAvailable,
  initialLogoUrl,
  initialBrandColor,
  initialAppIcon,
  initialWhiteLabel,
  websiteAvailable,
  initialWebsiteUrl,
  websiteSuggestion,
  siteGuard,
}: {
  clientSlug: string;
  clientName: string;
  /** False before migration 0031 - the form would only fail on save. */
  available: boolean;
  /** False before migration 0048 (app icon, white label). */
  iconAvailable: boolean;
  initialLogoUrl: string | null;
  initialBrandColor: string | null;
  initialAppIcon: AppIcon | null;
  initialWhiteLabel: boolean;
  /** False before migration 0032 (clients.website_url). */
  websiteAvailable: boolean;
  initialWebsiteUrl: string | null;
  websiteSuggestion: string | null;
  /** Website guard status line (migration 0045); null = nothing to show. */
  siteGuard: SiteLine | null;
}) {
  const initialIconUrl = initialAppIcon?.from === "icon" ? initialAppIcon.url : "";
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl ?? "");
  const [iconUrl, setIconUrl] = useState(initialIconUrl);
  const [color, setColor] = useState(initialBrandColor ?? "");
  const [whiteLabel, setWhiteLabel] = useState(initialWhiteLabel);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, startTransition] = useTransition();

  // After a save the server re-renders with what was actually stored.
  useEffect(() => setLogoUrl(initialLogoUrl ?? ""), [initialLogoUrl]);
  useEffect(() => setIconUrl(initialIconUrl), [initialIconUrl]);
  useEffect(() => setColor(initialBrandColor ?? ""), [initialBrandColor]);
  useEffect(() => setWhiteLabel(initialWhiteLabel), [initialWhiteLabel]);

  const urlError = (value: string, what: string) =>
    value && !safeLogoUrl(value)
      ? value.length > LOGO_URL_MAX
        ? `${what}: link może mieć maksymalnie ${LOGO_URL_MAX} znaków.`
        : `${what}: wklej pełny link zaczynający się od https://`
      : null;

  const trimmedLogo = logoUrl.trim();
  const previewLogo = safeLogoUrl(trimmedLogo);
  const logoError = urlError(trimmedLogo, "Logo");
  const trimmedIcon = iconUrl.trim();
  const previewIcon = safeLogoUrl(trimmedIcon);
  const iconError = urlError(trimmedIcon, "Ikona");
  const trimmedColor = color.trim();
  const colorValid = BRAND_COLOR_RE.test(trimmedColor);
  const colorError = trimmedColor && !colorValid ? "Format #RRGGBB, np. #1E40AF." : null;
  const palette = colorValid ? brandPalette(trimmedColor) : null;
  const dirty =
    trimmedLogo !== (initialLogoUrl ?? "") ||
    trimmedIcon !== initialIconUrl ||
    trimmedColor.toLowerCase() !== (initialBrandColor ?? "") ||
    whiteLabel !== initialWhiteLabel;
  const hasCustomLook = Boolean(initialLogoUrl || initialBrandColor || initialAppIcon || initialWhiteLabel);

  // Which image the tab and the phone would show after a save: the separate
  // icon, else the logo if square, else Kaleido's (the save re-checks the
  // real file; this is the preview's in-browser guess).
  const iconCheck = useIconCheck(previewIcon);
  const logoCheck = useIconCheck(previewIcon ? null : previewLogo);
  const tabIcon = previewIcon
    ? iconCheck.state === "ok" || iconCheck.state === "loading"
      ? previewIcon
      : null
    : previewLogo && logoCheck.state === "ok"
      ? previewLogo
      : null;
  const iconHint = previewIcon
    ? iconCheck.state === "bad"
      ? `Ta ikona ${iconCheck.reason} - zapis jej nie przyjmie. Potrzebny kwadrat PNG, WebP albo SVG, min. 144 px.`
      : "Na karcie przeglądarki i jako aplikacja na telefonie."
    : previewLogo
      ? logoCheck.state === "ok"
        ? "Logo jest kwadratowe, więc posłuży też jako ikona karty i aplikacji."
        : logoCheck.state === "bad"
          ? `Logo ${logoCheck.reason}, więc karta i aplikacja na telefonie dostaną ikonę Kaleido - chyba że wkleisz osobną, kwadratową ikonę.`
          : "Sprawdzam, czy logo nada się na ikonę…"
      : "Bez logo i ikony karta i aplikacja mają ikonę Kaleido.";

  function save() {
    if (logoError || iconError || colorError) return;
    startTransition(async () => {
      const res = await saveClientBranding({
        clientSlug,
        logoUrl: trimmedLogo,
        iconUrl: trimmedIcon,
        brandColor: trimmedColor,
        whiteLabel,
      });
      announceBrandingResult(res, "Zapisano wygląd panelu");
    });
  }

  function reset() {
    startTransition(async () => {
      const res = await resetClientBranding({ clientSlug });
      setConfirmReset(false);
      if (res.ok) toast.success("Przywrócono wygląd Kaleido");
      else toast.error(res.error);
    });
  }

  return (
    <div id="wyglad" className="scroll-mt-32 space-y-4">
      <SettingsHeading
        kicker="Ustawienia · Marka"
        title="Wygląd panelu"
        description="Logo, ikona i kolor klienta w panelu, na karcie przeglądarki, w aplikacji na telefonie, w PDF-ie, w linku dla zarządu i w e-mailach - żeby panel wyglądał jak jego własne narzędzie."
      />

      <Card className="max-w-3xl">
        <CardContent className="pt-6">
          {!available ? (
            <p className="text-sm text-muted-foreground">
              Uruchom w Supabase migrację{" "}
              <code className="rounded bg-muted px-1">0031_client_branding.sql</code>,
              żeby ustawić logo i kolor klienta.
            </p>
          ) : (
            <div className="flex flex-col gap-6">
              <BrandingWebsiteFetch
                clientSlug={clientSlug}
                currentLogoUrl={initialLogoUrl}
                currentIconUrl={initialIconUrl || null}
                currentBrandColor={initialBrandColor}
                websiteAvailable={websiteAvailable}
                initialWebsiteUrl={initialWebsiteUrl}
                websiteSuggestion={websiteSuggestion}
                siteGuard={siteGuard}
              />
              <form
                className="flex flex-col gap-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  save();
                }}
              >
                {/* Logo */}
                <div className="flex flex-col gap-2">
                  <label htmlFor="brand-logo-url" className="text-sm font-medium">
                    Link do logo
                  </label>
                  <input
                    id="brand-logo-url"
                    type="url"
                    inputMode="url"
                    maxLength={LOGO_URL_MAX}
                    placeholder="https://www.example.pl/logo.png"
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    aria-invalid={logoError ? true : undefined}
                    aria-describedby="brand-logo-hint"
                    className={cn(FIELD_CLASS, "min-w-0 text-sm")}
                  />
                  <p id="brand-logo-hint" className="text-xs text-muted-foreground">
                    {logoError ? (
                      <span className="text-destructive">{logoError}</span>
                    ) : (
                      <>
                        PNG albo SVG, najlepiej z przezroczystym tłem - w nagłówku panelu. W trybie
                        ciemnym stanie na białej plakietce. E-maile pokażą tylko PNG/JPG (skrzynki
                        nie wyświetlają SVG).
                      </>
                    )}
                  </p>
                </div>

                {/* App icon */}
                <div className="flex flex-col gap-2">
                  <label htmlFor="brand-icon-url" className="text-sm font-medium">
                    Ikona (karta przeglądarki i telefon) <span className="font-normal text-muted-foreground">- opcjonalnie</span>
                  </label>
                  <input
                    id="brand-icon-url"
                    type="url"
                    inputMode="url"
                    maxLength={LOGO_URL_MAX}
                    placeholder="https://www.example.pl/apple-touch-icon.png"
                    value={iconUrl}
                    onChange={(e) => setIconUrl(e.target.value)}
                    disabled={!iconAvailable}
                    aria-invalid={iconError ? true : undefined}
                    aria-describedby="brand-icon-hint"
                    className={cn(FIELD_CLASS, "min-w-0 text-sm disabled:cursor-not-allowed disabled:opacity-60")}
                  />
                  <p id="brand-icon-hint" className="text-xs text-muted-foreground">
                    {!iconAvailable ? (
                      <>
                        Uruchom migrację{" "}
                        <code className="rounded bg-muted px-1">0048_client_app_icon_white_label.sql</code>,
                        żeby ustawić ikonę i white label.
                      </>
                    ) : iconError ? (
                      <span className="text-destructive">{iconError}</span>
                    ) : (
                      <>
                        {iconHint}
                        {initialAppIcon ? (
                          <> Teraz: ikona {ICON_SOURCE[initialAppIcon.from]}.</>
                        ) : null}
                      </>
                    )}
                  </p>
                </div>

                {/* Brand colour */}
                <div className="flex flex-col gap-2">
                  <label htmlFor="brand-color-text" className="text-sm font-medium">
                    Kolor marki
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="color"
                      aria-label="Wybierz kolor marki"
                      value={colorValid ? trimmedColor.toLowerCase() : BRAND_COLOR_PICKER_START}
                      onChange={(e) => setColor(e.target.value)}
                      className={cn(FIELD_CLASS, "w-12 cursor-pointer p-1")}
                    />
                    <input
                      id="brand-color-text"
                      placeholder="brak (kolory Kaleido)"
                      maxLength={7}
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      aria-invalid={colorError ? true : undefined}
                      aria-describedby="brand-color-hint"
                      className={cn(FIELD_CLASS, "w-40 font-mono text-sm uppercase")}
                    />
                    {palette ? (
                      // The computed shades, each on the colour its text will use.
                      <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        {[
                          { label: "jasny", hex: palette.light.fill },
                          { label: "ciemny", hex: palette.dark.fill },
                        ].map((s) => (
                          <span key={s.label} className="inline-flex items-center gap-1">
                            <span
                              aria-hidden
                              style={clientAccentStyle(s.hex)}
                              className="h-4 w-4 rounded-full border border-border bg-client-accent"
                            />
                            {s.label} <span className="font-mono uppercase">{s.hex}</span>
                          </span>
                        ))}
                      </span>
                    ) : null}
                  </div>
                  <p id="brand-color-hint" className="text-xs text-muted-foreground">
                    {colorError ? (
                      <span className="text-destructive">{colorError}</span>
                    ) : (
                      <>
                        Aktywna zakładka, główne przyciski, wybrane filtry, obwódka fokusu i linia
                        głównego wykresu. Odcienie dla trybu jasnego i ciemnego liczymy tak, żeby
                        tekst zawsze był czytelny.
                      </>
                    )}
                  </p>
                </div>

                {/* White label */}
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={whiteLabel}
                    onChange={(e) => setWhiteLabel(e.target.checked)}
                    disabled={!iconAvailable}
                    className={`${CHECKBOX_CLASS} mt-0.5`}
                  />
                  <span>
                    <span className="font-medium">White label - bez znaku agencji</span>
                    <span className="block text-xs text-muted-foreground">
                      Ukrywa „Przygotowane przez pato” i znak wodny w panelu klienta, w prezentacji i
                      na okładce raportu. Dla agencji, które odsprzedają panel pod swoją marką.
                    </span>
                  </span>
                </label>

                {/* Live preview */}
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">Podgląd</span>
                  <BrandingPreview
                    clientName={clientName}
                    logoUrl={previewLogo}
                    tabIcon={tabIcon}
                    color={colorValid ? trimmedColor : null}
                    whiteLabel={whiteLabel}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="submit"
                    size="pill"
                    className="w-fit"
                    disabled={pending || !dirty || Boolean(logoError || iconError || colorError)}
                  >
                    {pending ? "Zapisuję…" : "Zapisz wygląd"}
                  </Button>
                  {confirmReset ? (
                    <span className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-muted-foreground">Usunąć logo, ikonę i kolor klienta?</span>
                      <Button type="button" size="pill" variant="destructive" disabled={pending} onClick={reset}>
                        Tak, przywróć
                      </Button>
                      <Button type="button" size="pill" variant="ghost" disabled={pending} onClick={() => setConfirmReset(false)}>
                        Anuluj
                      </Button>
                    </span>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="pill"
                      className="gap-1.5"
                      disabled={pending || !hasCustomLook}
                      onClick={() => setConfirmReset(true)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      Przywróć wygląd Kaleido
                    </Button>
                  )}
                  {dirty ? <span className="text-xs text-muted-foreground">Masz niezapisane zmiany.</span> : null}
                </div>
              </form>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

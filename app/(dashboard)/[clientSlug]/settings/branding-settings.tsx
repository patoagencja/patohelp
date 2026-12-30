"use client";

import { useEffect, useState, useTransition } from "react";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { SiteLine } from "@/lib/alerts/site-guard";
import type { AppIcon } from "@/lib/branding/app-icon";
import { logoTreatment, type LogoLook } from "@/lib/branding/logo-look";
import { brandTheme, parseTriplet, toHex } from "@/lib/branding/palette";
import { CLIENT_NAME_MAX, validateClientName } from "@/lib/clients/name";
import {
  BRAND_COLOR_PICKER_START,
  BRAND_COLOR_RE,
  LOGO_URL_MAX,
  clientAccentStyle,
  safeLogoUrl,
} from "@/lib/dashboard/branding";
import { cn } from "@/lib/utils";

import { checkLogoLook, resetClientBranding, saveClientBranding, saveClientName } from "./branding-actions";
import { BrandingPreview, useIconCheck } from "./branding-preview";
import { BrandingWebsiteFetch, announceBrandingResult } from "./branding-website-fetch";
import { CHECKBOX_CLASS, FIELD_CLASS } from "./form-styles";
import { SettingsHeading } from "./settings-heading";

const ICON_SOURCE: Record<AppIcon["from"], string> = {
  icon: "z osobnej ikony",
  logo: "z logo (jest kwadratowe)",
};

/** Below this many pixels of height a bitmap logo turns soft on hi-DPI screens. */
const SHARP_LOGO_PX = 56;

/** What the panel will do with this logo, in a sentence for the agency. */
function logoNote(look: LogoLook | null, checking: boolean): string {
  if (checking) return "Sprawdzam, jak logo będzie wyglądać w trybie ciemnym…";
  if (!look) {
    return "Nie udało się odczytać pliku (albo to JPG/WebP) - w trybie ciemnym logo dostanie małą, jasną plakietkę. Najlepiej PNG z przezroczystym tłem albo SVG.";
  }
  const t = logoTreatment(look);
  const lowRes =
    look.format === "png" && look.height && look.height < SHARP_LOGO_PX
      ? ` Plik ma tylko ${look.height} px wysokości - na ekranach o wysokiej rozdzielczości będzie lekko miękki; najlepiej SVG albo PNG min. 64 px wysokości.`
      : "";
  const what = look.adaptive
    ? "SVG samo dopasowuje kolory do trybu ciemnego."
    : t.dark === "white"
      ? "Ciemne logo - w trybie ciemnym pokażemy je na biało, bez plakietki."
      : t.dark === "box"
        ? "Logo ma własne białe tło - w trybie ciemnym odwrócimy jasność, żeby tło wtopiło się w nagłówek. Ładniej wygląda PNG z przezroczystym tłem."
        : t.dark === "invert"
          ? "Kolorowe logo z ciemnymi elementami - w trybie ciemnym odwrócimy jasność, zachowując barwy."
          : t.light === "darken"
            ? "Jasne logo - w trybie jasnym pokażemy je na ciemno."
            : t.light === "invert"
              ? "Logo zrobione na ciemne tło - w trybie jasnym odwrócimy jasność, zachowując barwy."
              : "Logo dobrze czyta się w obu trybach - pokażemy je tak, jak jest.";
  return what + lowRes;
}

const hexOf = (triplet: string) => {
  const p = parseTriplet(triplet);
  return p ? toHex(p.rgb) : "#000000";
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
  initialLogoLook,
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
  /** How the saved logo sits on the header (getLogoLook); null = unknown. */
  initialLogoLook: LogoLook | null;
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
  const [name, setName] = useState(clientName);
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl ?? "");
  const [iconUrl, setIconUrl] = useState(initialIconUrl);
  const [color, setColor] = useState(initialBrandColor ?? "");
  const [whiteLabel, setWhiteLabel] = useState(initialWhiteLabel);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, startTransition] = useTransition();

  // After a save the server re-renders with what was actually stored.
  useEffect(() => setName(clientName), [clientName]);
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
  const theme = colorValid ? brandTheme(trimmedColor) : null;
  const nameCheck = validateClientName(name);
  const nameError = nameCheck.ok ? null : nameCheck.error;
  const nameDirty = nameCheck.ok && nameCheck.name !== clientName;
  const lookDirty =
    trimmedLogo !== (initialLogoUrl ?? "") ||
    trimmedIcon !== initialIconUrl ||
    trimmedColor.toLowerCase() !== (initialBrandColor ?? "") ||
    whiteLabel !== initialWhiteLabel;
  const dirty = nameDirty || lookDirty;

  // How the logo will sit on the dark header: the saved answer for the saved
  // URL, otherwise one server read of the URL being typed (debounced).
  const [logoLook, setLogoLook] = useState<LogoLook | null>(initialLogoLook);
  const [lookChecking, setLookChecking] = useState(false);
  useEffect(() => {
    if (!previewLogo || previewLogo === initialLogoUrl) {
      setLogoLook(initialLogoLook);
      setLookChecking(false);
      return;
    }
    let live = true;
    setLookChecking(true);
    const t = setTimeout(() => {
      checkLogoLook({ clientSlug, logoUrl: previewLogo })
        .then((look) => live && setLogoLook(look))
        .catch(() => live && setLogoLook(null))
        .finally(() => live && setLookChecking(false));
    }, 450);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [previewLogo, initialLogoUrl, initialLogoLook, clientSlug]);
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
    if (nameError || logoError || iconError || colorError) return;
    startTransition(async () => {
      if (nameDirty && nameCheck.ok) {
        const renamed = await saveClientName({ clientSlug, name: nameCheck.name });
        if (!renamed.ok) {
          toast.error(renamed.error);
          return;
        }
        if (!lookDirty) {
          toast.success("Zapisano nazwę klienta");
          return;
        }
      }
      const res = await saveClientBranding({
        clientSlug,
        logoUrl: trimmedLogo,
        iconUrl: trimmedIcon,
        brandColor: trimmedColor,
        whiteLabel,
      });
      announceBrandingResult(res, nameDirty ? "Zapisano nazwę i wygląd panelu" : "Zapisano wygląd panelu");
      if (res.ok) setLogoLook(res.logoLook);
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
        description="Nazwa, logo, ikona i kolor klienta w panelu, na karcie przeglądarki, w aplikacji na telefonie, w PDF-ie, w linku dla zarządu i w e-mailach - żeby panel wyglądał jak jego własne narzędzie."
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
                {/* Display name */}
                <div className="flex flex-col gap-2">
                  <label htmlFor="brand-client-name" className="text-sm font-medium">
                    Nazwa klienta
                  </label>
                  <input
                    id="brand-client-name"
                    maxLength={CLIENT_NAME_MAX}
                    autoComplete="organization"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby="brand-client-name-hint"
                    className={cn(FIELD_CLASS, "min-w-0 text-sm sm:max-w-sm")}
                  />
                  <p id="brand-client-name-hint" className="text-xs text-muted-foreground">
                    {nameError ? (
                      <span className="text-destructive">{nameError}</span>
                    ) : (
                      <>
                        W nagłówku (gdy nie ma logo), w tytule karty, w aplikacji na telefonie, w
                        przełączniku klientów i w e-mailach. Adres panelu (/{clientSlug}) się nie zmienia.
                      </>
                    )}
                  </p>
                </div>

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
                        PNG albo SVG, najlepiej z przezroczystym tłem - prosto na szkle nagłówka.{" "}
                        {previewLogo ? logoNote(logoLook, lookChecking) : null} E-maile pokażą tylko
                        PNG/JPG (skrzynki nie wyświetlają SVG).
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
                    {theme ? (
                      // The theme in three swatches per mode: paper, the
                      // selected pill, the accent (its dot, lines, links).
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
                        {(["light", "dark"] as const).map((mode) => (
                          <span key={mode} className="inline-flex items-center gap-1.5">
                            {mode === "light" ? "jasny" : "ciemny"}
                            <span className="inline-flex -space-x-1">
                              {[theme[mode].background, theme[mode].anchor, theme[mode]["anchor-dot"]].map((v, i) => (
                                <span
                                  key={i}
                                  aria-hidden
                                  title={hexOf(v).toUpperCase()}
                                  style={clientAccentStyle(hexOf(v))}
                                  className="h-4 w-4 rounded-full border border-border bg-client-accent"
                                />
                              ))}
                            </span>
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
                        Z koloru liczymy cały motyw panelu: tło i karty w odcieniu marki (dla
                        pomarańczowego - kremowe, w trybie ciemnym ciepła czerń), aktywną zakładkę z
                        kropką w kolorze marki, obwódkę fokusu, linki, główną serię wykresów i spokojne
                        kolory pozostałych serii. Kolory statusów (dobrze / uwaga / źle) zostają bez
                        zmian, a kontrast sprawdzamy w obu trybach.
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
                    clientName={nameCheck.ok ? nameCheck.name : clientName}
                    logoUrl={previewLogo}
                    logoLook={logoLook}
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
                    disabled={pending || !dirty || Boolean(nameError || logoError || iconError || colorError)}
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

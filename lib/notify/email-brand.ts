// The client's brand in e-mails that are about one client (weekly / monthly
// digest, alerts, the invitation, the season pulse): their logo in a white
// header strip, their colour on the thin accent line and the main button,
// and the hero band in the theme's deep brand-hued ink - never a big
// saturated block.
//
// Pure and import-free (unit tests run it under Node's type stripping, and
// lib/auth/login-email.ts must stay import-free too): the caller turns
// clients.brand_color into readable shades with lib/branding/palette.ts and
// hands them over; everything is re-validated and escaped here, because the
// values end up inside HTML attributes.

export interface EmailBrand {
  /** https, non-SVG logo (Gmail and Outlook don't show SVG); null = none. */
  logoUrl: string | null;
  /** #rrggbb fill for the hero / button; null = the mail's own palette. */
  accent: string | null;
  /** Text on `accent` (>= 4.5:1). */
  onAccent: string | null;
  /** Brand-coloured text (links) on white (>= 4.5:1). */
  link: string | null;
  /** The hero band: deep brand-hued ink, and the cream text on it (>= 7:1). */
  hero: string | null;
  onHero: string | null;
}

export const NO_EMAIL_BRAND: EmailBrand = { logoUrl: null, accent: null, onAccent: null, link: null, hero: null, onHero: null };

const HEX_RE = /^#[0-9a-f]{6}$/i;
const URL_MAX = 500;

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const hex = (v: unknown): string | null => (typeof v === "string" && HEX_RE.test(v.trim()) ? v.trim().toLowerCase() : null);

/**
 * The logo as an e-mail can show it: https only and no SVG - Gmail and
 * Outlook don't render SVG images, and a broken-image icon in the header is
 * worse than the name alone.
 */
export function emailLogoUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v.length > URL_MAX || /\s/.test(v)) return null;
  try {
    const url = new URL(v);
    if (url.protocol !== "https:" || !url.hostname) return null;
    return /\.svgz?$/i.test(url.pathname) ? null : url.toString();
  } catch {
    return null;
  }
}

/**
 * An EmailBrand from the stored logo and the brand's e-mail tone
 * (brandEmailTone(color) in lib/branding/palette.ts). Missing or malformed
 * parts fall back to the mail's own look; a colour only counts with its
 * readable text colour.
 */
export function emailBrand(
  logoUrl: unknown,
  tone: { fill: string; onFill: string; text: string; deep?: string; onDeep?: string } | null | undefined
): EmailBrand {
  const accent = hex(tone?.fill);
  const onAccent = hex(tone?.onFill);
  const hero = hex(tone?.deep);
  const onHero = hex(tone?.onDeep);
  return {
    logoUrl: emailLogoUrl(logoUrl),
    accent: accent && onAccent ? accent : null,
    onAccent: accent && onAccent ? onAccent : null,
    link: hex(tone?.text),
    hero: hero && onHero ? hero : null,
    onHero: hero && onHero ? onHero : null,
  };
}

/**
 * A full-width table row with the logo on white (logos are drawn for white;
 * on a coloured hero a dark logo would vanish), plus the brand's accent line
 * under it. Empty when there is neither. Fixed width/height attributes for
 * Outlook, which ignores CSS sizing; other clients keep the aspect ratio.
 */
export function brandHeaderRows(brand: EmailBrand, alt: string, padX = 32): string {
  const logo = brand.logoUrl
    ? `<tr>
          <td class="px" style="padding:20px ${padX}px;background:#ffffff${brand.accent ? "" : ";border-bottom:1px solid #e2e8f0"}">
            <img src="${esc(brand.logoUrl)}" alt="${esc(alt)}" width="160" height="40" style="display:block;width:auto;max-width:200px;height:40px;border:0;outline:none;text-decoration:none">
          </td>
        </tr>`
    : "";
  const line = brand.accent
    ? `<tr><td height="4" style="height:4px;line-height:4px;font-size:0;mso-line-height-rule:exactly;background:${esc(brand.accent)}">&nbsp;</td></tr>`
    : "";
  return `${logo}${line}`;
}

/** The small product line every one of these mails ends with. */
export const KALEIDO_FOOTER = "Kaleido · przygotowane przez patoagencja";

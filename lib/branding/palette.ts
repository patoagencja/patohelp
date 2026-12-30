// Colour maths for "Wygląd panelu": one stored brand colour (clients.
// brand_color, #rrggbb) becomes the shades the panel can actually use
// without losing contrast - a fill for pills and buttons with a readable
// text colour on it, and a line colour for focus rings and the main chart,
// each for the light and for the dark theme.
//
// Import-free and pure: the unit tests run it under Node's type stripping,
// the settings preview runs it in the browser, the layout and the e-mails on
// the server.

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Hsl {
  /** 0-360 */
  h: number;
  /** 0-1 */
  s: number;
  /** 0-1 */
  l: number;
}

const HEX_RE = /^#([0-9a-f]{6})$/i;

/** "#0E7490" -> {r,g,b}; anything but a strict #rrggbb is null. */
export function parseHex(hex: string): Rgb | null {
  const m = HEX_RE.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  const part = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** WCAG 2.x relative luminance. */
export function luminance({ r, g, b }: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio, 1-21. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Contrast of two #rrggbb strings (0 when either is malformed). */
export function contrastHex(a: string, b: string): number {
  const pa = parseHex(a);
  const pb = parseHex(b);
  return pa && pb ? contrast(pa, pb) : 0;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  if (s === 0) {
    const v = l * 255;
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const hn = h / 360;
  return { r: channel(hn + 1 / 3) * 255, g: channel(hn) * 255, b: channel(hn - 1 / 3) * 255 };
}

/** "#0e7490" -> "192 82% 31%": the triplet shape the design tokens use
 *  (hsl(var(--anchor) / <alpha>)). Null for a malformed colour. */
export function hslTriplet(hex: string): string | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const { h, s, l } = rgbToHsl(rgb);
  const one = (v: number) => Math.round(v * 10) / 10;
  return `${one(h)} ${one(s * 100)}% ${one(l * 100)}%`;
}

// The surfaces the shades are measured against: the worst case of each
// theme (globals.css). Light: the warm canvas (--bg), darker than the white
// glass. Dark: frosted glass over the dark canvas, the lightest dark surface
// a line or pill sits on.
export const LIGHT_SURFACE = "#f5f3ee";
export const DARK_SURFACE = "#2a2b2e";
// Text on a brand fill: white, or the design's near-black ink.
export const ON_FILL_LIGHT = "#ffffff";
export const ON_FILL_DARK = "#16171a";

/** WCAG AA for body text. */
export const TEXT_CONTRAST = 4.5;
/** WCAG AA for UI parts: focus rings, chart lines, state fills. */
export const UI_CONTRAST = 3;
/** A light-theme pill must at least stand out from the canvas it sits on. */
export const FILL_MIN_CONTRAST = 1.5;
// Below this HSL saturation a colour reads as grey; such pills go to (near)
// ink / paper like Kaleido's own selected pill.
const ACHROMATIC_SATURATION = 0.08;
const ACHROMATIC_FILL_CONTRAST = 10;

/**
 * Move `color` darker or lighter (HSL lightness, hue and saturation kept)
 * just far enough to reach `target` contrast against `against`. Returns the
 * colour unchanged when it already passes.
 */
export function shiftToContrast(color: Rgb, against: Rgb, target: number, direction: "darker" | "lighter"): Rgb {
  if (contrast(color, against) >= target) return color;
  const hsl = rgbToHsl(color);
  // Binary search over lightness between the colour and black / white.
  let lo = direction === "darker" ? 0 : hsl.l;
  let hi = direction === "darker" ? hsl.l : 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const ok = contrast(hslToRgb({ ...hsl, l: mid }), against) >= target;
    // Keep the passing end, move the other one towards it.
    if (direction === "darker") {
      if (ok) lo = mid;
      else hi = mid;
    } else if (ok) hi = mid;
    else lo = mid;
  }
  let l = direction === "darker" ? lo : hi;
  // Rounding to whole RGB values can land a hair under the target: nudge on.
  let out = roundRgb(hslToRgb({ ...hsl, l }));
  for (let i = 0; i < 100 && contrast(out, against) < target; i++) {
    l = direction === "darker" ? Math.max(0, l - 0.005) : Math.min(1, l + 0.005);
    out = roundRgb(hslToRgb({ ...hsl, l }));
  }
  return out;
}

function roundRgb({ r, g, b }: Rgb): Rgb {
  return { r: Math.round(r), g: Math.round(g), b: Math.round(b) };
}

/** White or near-black, whichever reads better on `fill`. */
export function readableOn(fill: Rgb): Rgb {
  const white = parseHex(ON_FILL_LIGHT)!;
  const ink = parseHex(ON_FILL_DARK)!;
  return contrast(fill, white) >= contrast(fill, ink) ? white : ink;
}

/** A fill and the text colour on it, at >= 4.5:1 (the fill moves if it must). */
function fillWithText(fill: Rgb): { fill: Rgb; text: Rgb } {
  const text = readableOn(fill);
  const white = luminance(text) > 0.5;
  // White text: darken the fill until it reads; ink text: lighten it.
  const adjusted = shiftToContrast(fill, text, TEXT_CONTRAST, white ? "darker" : "lighter");
  return { fill: adjusted, text };
}

export interface BrandTone {
  /** Pills, primary buttons, the e-mail hero. */
  fill: string;
  /** Text and icons on `fill` (>= 4.5:1). */
  onFill: string;
  /** Focus rings and chart lines on the theme's surfaces (>= 3:1 light,
   *  >= 4.5:1 dark). */
  line: string;
  /** Brand-coloured text (links) on the theme's surfaces (>= 4.5:1). */
  text: string;
}

export interface BrandPalette {
  /** The stored colour, lower-case #rrggbb. */
  base: string;
  light: BrandTone;
  dark: BrandTone;
}

/**
 * The shades of one brand colour. Light theme: the colour itself where it
 * can be (a yellow or a white is darkened until the pill stands out from the
 * canvas). Dark theme: lightened until it stands out from the dark glass, so
 * a navy brand doesn't turn into a black hole. Text on each fill is white or
 * ink, whichever passes; when neither does at the brand's own lightness the
 * fill moves a little instead of the text failing.
 */
export function brandPalette(hex: string | null | undefined): BrandPalette | null {
  const base = hex ? parseHex(hex) : null;
  if (!base) return null;
  const light = parseHex(LIGHT_SURFACE)!;
  const dark = parseHex(DARK_SURFACE)!;

  // A black, white or grey "brand" has no hue to carry: its pill follows
  // Kaleido's own ink pill instead (near-black in light, near-white in dark)
  // rather than ending up a washed-out grey that reads as disabled.
  const achromatic = rgbToHsl(base).s < ACHROMATIC_SATURATION;
  const lightFill = fillWithText(
    shiftToContrast(base, light, achromatic ? ACHROMATIC_FILL_CONTRAST : FILL_MIN_CONTRAST, "darker")
  );
  const darkFill = fillWithText(
    shiftToContrast(base, dark, achromatic ? ACHROMATIC_FILL_CONTRAST : UI_CONTRAST, "lighter")
  );

  return {
    base: toHex(base),
    light: {
      fill: toHex(lightFill.fill),
      onFill: toHex(lightFill.text),
      line: toHex(shiftToContrast(base, light, UI_CONTRAST, "darker")),
      text: toHex(shiftToContrast(base, light, TEXT_CONTRAST, "darker")),
    },
    dark: {
      fill: toHex(darkFill.fill),
      onFill: toHex(darkFill.text),
      // A thin line on dark glass reads dimmer than the same ratio on paper:
      // the dark theme's line gets the text ratio.
      line: toHex(shiftToContrast(base, dark, TEXT_CONTRAST, "lighter")),
      text: toHex(shiftToContrast(base, dark, TEXT_CONTRAST, "lighter")),
    },
  };
}

/**
 * The CSS variables the panel's brand rules read (globals.css, "Client
 * brand"): HSL triplets per theme, built only from parsed numbers, so a
 * value from the database can never smuggle anything else into a style
 * attribute. Null when there is no valid colour.
 */
export function brandCssVariables(hex: string | null | undefined): Record<string, string> | null {
  const p = brandPalette(hex);
  if (!p) return null;
  const t = (v: string) => hslTriplet(v)!;
  return {
    "--client-accent": p.base,
    "--brand-l": t(p.light.fill),
    "--brand-l-fg": t(p.light.onFill),
    "--brand-l-line": t(p.light.line),
    "--brand-d": t(p.dark.fill),
    "--brand-d-fg": t(p.dark.onFill),
    "--brand-d-line": t(p.dark.line),
  };
}

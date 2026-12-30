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

// ---------------------------------------------------------------------------
// Brand theme: the whole panel in the client's colours, not one coloured
// button. The stored colour becomes a complete set of design tokens per
// theme:
// - surfaces (canvas, glass, cards, chips, borders, skeletons) faintly
//   tinted with the brand's hue - an orange gives warm cream paper in light
//   and a warm near-black in dark instead of Kaleido's neutral greys;
// - ink stays near-black / near-white (a hint of the hue, no more);
// - accents: the selected pill becomes a deep brand-hued ink with the brand
//   itself as its dot, focus rings, links, Kaleido's signature lime (CTA
//   circles, dots, records, the live mark), the primary chart series and a
//   calm categorical palette around it (a deep brand ink, a muted sibling, a
//   cool slate for separation);
// - semantic colours (good / warning / bad, AI) are left alone, so "on
//   track" never turns orange next to an amber "behind".
// Every pair that carries text or a line is pushed to its contrast target;
// palette.test.ts checks them all against the surfaces they land on.

/** Design tokens the brand theme sets; globals.css maps each, per theme. */
export const THEME_TOKENS = [
  "background",
  "card",
  "popover",
  "muted",
  "border",
  "input",
  "segment",
  "foreground",
  "muted-foreground",
  "hairline",
  "ink-2",
  "ink-3",
  "g1",
  "g2",
  "chip",
  "chip-hover",
  "line",
  "tip",
  "shadow",
  "primary",
  "primary-foreground",
  "accent",
  "accent-foreground",
  "ring",
  "anchor",
  "anchor-foreground",
  "anchor-dot",
  "anchor-muted",
  "anchor-border",
  "lime",
  "lime-soft",
  "lime-foreground",
  "lime-line",
  "olive",
  "olive-soft",
  "mint",
  "violet",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "chart-muted",
  "tooltip",
  "tooltip-foreground",
  "blob1",
  "blob2",
  "blob3",
  "orb1",
  "orb2",
  "orb3",
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];
/** One theme: HSL triplets ("26 78.6% 96.5%"), some with alpha ("… / 0.05"). */
export type ThemeTokens = Record<ThemeToken, string>;

export interface BrandTheme {
  light: ThemeTokens;
  dark: ThemeTokens;
}

/** The sky's brand glow stays this faint: a hint, not a colour wash. */
export const SKY_TINT_MAX = 0.06;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const wrapHue = (h: number) => ((h % 360) + 360) % 360;

/** Hue `h` with `chroma` (0-1 of the RGB range) at HSL lightness `l`, as whole RGB. */
function tint(h: number, chroma: number, l: number): Rgb {
  const light = clamp01(l);
  const room = 1 - Math.abs(2 * light - 1);
  const s = room <= 0 ? 0 : clamp01(chroma / room);
  return roundRgb(hslToRgb({ h: wrapHue(h), s, l: light }));
}

/** `fg` at `alpha` over `bg`: the colour that actually lands on screen. */
export function composite(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const mix = (f: number, b: number) => b + (f - b) * alpha;
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b) };
}

/** "h s% l%" (+ " / a") for a colour - only parsed numbers ever reach CSS. */
function triplet(rgb: Rgb, alpha?: number): string {
  const t = hslTriplet(toHex(rgb))!;
  return alpha === undefined || alpha >= 1 ? t : `${t} / ${Math.round(alpha * 1000) / 1000}`;
}

/** A token value back to its colour and alpha ("26 78.6% 96.5% / 0.05"). */
export function parseTriplet(value: string): { rgb: Rgb; alpha: number } | null {
  const m = /^(\d+(?:\.\d+)?) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%(?: \/ (\d*\.?\d+))?$/.exec(value);
  if (!m) return null;
  const rgb = hslToRgb({ h: Number(m[1]), s: Number(m[2]) / 100, l: Number(m[3]) / 100 });
  return { rgb, alpha: m[4] === undefined ? 1 : Number(m[4]) };
}

// Margin over each target: values are rounded on the way to CSS.
const EPS = 0.08;

/**
 * The brand's theme. Lines and text derive from the stored colour; the
 * surfaces from its hue alone, leaning in as far as the colour is saturated
 * (a grey brand gets a neutral, Vercel-like grey theme).
 */
export function brandTheme(hex: string | null | undefined): BrandTheme | null {
  const base = hex ? parseHex(hex) : null;
  if (!base) return null;
  const hsl = rgbToHsl(base);
  const H = hsl.h;
  const achromatic = hsl.s < ACHROMATIC_SATURATION;
  // How far the surfaces lean towards the hue (0 grey .. 1 coloured).
  const k = achromatic ? 0 : clamp01((hsl.s - ACHROMATIC_SATURATION) / 0.3);
  // Yellows, greens and pinks look stronger than blues at the same chroma.
  const hf = H >= 45 && H <= 170 ? 0.75 : H >= 200 && H <= 290 ? 1.15 : H > 290 && H < 350 ? 0.78 : 1;
  const SLATE = H + 200;

  const light = (): ThemeTokens => {
    const canvas = tint(H, 0.055 * k * hf, 0.965);
    const card = tint(H, 0.006 * k, 0.996);
    const muted = tint(H, 0.042 * k * hf, 0.925);
    const ink = tint(H, 0.035 * k, 0.11);
    const glass = composite(tint(H, 0.01 * k, 0.997), 0.62, canvas);
    const deep = tint(H, 0.09 * k, 0.13);
    const accent = tint(H, 0.1 * k * hf, 0.925);
    const primary = shiftToContrast(base, muted, TEXT_CONTRAST + EPS, "darker");
    const line = shiftToContrast(base, muted, UI_CONTRAST + EPS, "darker");
    const limeText = tint(H, 0.06 * k, 0.1);
    const lime = achromatic
      ? tint(0, 0, 0.27)
      : shiftToContrast(roundRgb(hslToRgb({ h: H, s: Math.min(hsl.s, 0.78), l: Math.max(hsl.l, 0.6) })), limeText, TEXT_CONTRAST + EPS, "lighter");
    const limeOn = achromatic ? parseHex(ON_FILL_LIGHT)! : limeText;
    // Lines (focus, chart series) hold 3:1 even on the darkest light surface.
    const series = (h: number, chroma: number, l: number) => shiftToContrast(tint(h, chroma, l), muted, UI_CONTRAST + EPS, "darker");
    return {
      background: triplet(canvas),
      card: triplet(card),
      popover: triplet(tint(H, 0.012 * k, 0.99)),
      muted: triplet(muted),
      border: triplet(tint(H, 0.036 * k, 0.895)),
      input: triplet(tint(H, 0.036 * k, 0.855)),
      segment: triplet(card),
      foreground: triplet(ink),
      "muted-foreground": triplet(shiftToContrast(tint(H, 0.04 * k, 0.4), muted, TEXT_CONTRAST + EPS, "darker")),
      hairline: triplet(ink, 0.05),
      "ink-2": triplet(ink, 0.74),
      "ink-3": triplet(ink, inkAlpha(ink, [canvas, glass, muted], 0.66)),
      g1: triplet(tint(H, 0.01 * k, 0.997), 0.86),
      g2: triplet(tint(H, 0.01 * k, 0.997), 0.62),
      chip: triplet(deep, 0.05),
      "chip-hover": triplet(deep, 0.085),
      line: triplet(deep, 0.075),
      tip: triplet(tint(H, 0.01 * k, 0.995), 0.88),
      shadow: triplet(tint(H, 0.08 * k, 0.13)),
      primary: triplet(primary),
      "primary-foreground": triplet(readableOn(primary)),
      accent: triplet(accent),
      "accent-foreground": triplet(shiftToContrast(tint(H, 0.3 * k, 0.3), accent, TEXT_CONTRAST + EPS, "darker")),
      ring: triplet(line),
      anchor: triplet(deep),
      "anchor-foreground": triplet(tint(H, 0.02 * k, 0.975)),
      "anchor-dot": triplet(achromatic ? tint(0, 0, 0.75) : shiftToContrast(base, deep, UI_CONTRAST + EPS, "lighter")),
      "anchor-muted": triplet(tint(H, 0.03 * k, 0.72)),
      "anchor-border": triplet(tint(H, 0.06 * k, 0.24)),
      lime: triplet(lime),
      "lime-soft": triplet(tint(H, 0.16 * k * hf, 0.92)),
      "lime-foreground": triplet(limeOn),
      "lime-line": triplet(line),
      olive: triplet(tint(H + 18, 0.22 * k, 0.6)),
      "olive-soft": triplet(tint(H + 18, 0.08 * k, 0.92)),
      mint: triplet(tint(H - 4, 0.2 * k, 0.5)),
      violet: triplet(tint(SLATE, 0.1, 0.72)),
      "chart-1": triplet(line),
      "chart-2": triplet(series(H, 0.25 * k, 0.3)),
      "chart-3": triplet(series(H + 15, 0.3 * k, 0.5)),
      "chart-4": triplet(series(SLATE, 0.14, 0.5)),
      "chart-5": triplet(series(H + 35, 0.24 * k, 0.45)),
      "chart-6": triplet(series(H, 0.06 * k, 0.5)),
      "chart-muted": triplet(tint(H, 0.03 * k, 0.66)),
      tooltip: triplet(deep),
      "tooltip-foreground": triplet(tint(H, 0.02 * k, 0.96)),
      blob1: triplet(base, achromatic ? 0 : SKY_TINT_MAX),
      blob2: triplet(tint(H + 28, 0.55 * k, 0.7), 0.06 * k),
      blob3: triplet(tint(H - 30, 0.4 * k, 0.75), 0.045 * k),
      orb1: triplet(tint(H, 0.44 * k, 0.76)),
      orb2: triplet(tint(H + 34, 0.32 * k, 0.82)),
      orb3: triplet(tint(SLATE, 0.16, 0.83)),
    };
  };

  const dark = (): ThemeTokens => {
    const canvas = tint(H, 0.025 * k * hf, 0.095);
    const card = tint(H, 0.022 * k, 0.145);
    const muted = tint(H, 0.02 * k, 0.175);
    const ink = tint(H, 0.03 * k, 0.95);
    const glassInk = tint(H, 0.06 * k, 0.93);
    const glass = composite(glassInk, 0.075, canvas);
    // The lightest dark surface a line or text sits on (bg-muted, glass).
    const lift = muted;
    const cream = tint(H, 0.035 * k, 0.94);
    const deepInk = tint(H, 0.07 * k, 0.1);
    const primary = shiftToContrast(base, lift, TEXT_CONTRAST + EPS, "lighter");
    const line = shiftToContrast(base, lift, TEXT_CONTRAST + EPS, "lighter");
    const accent = tint(H, 0.05 * k, 0.18);
    const limeText = tint(H, 0.06 * k, 0.09);
    const lime = achromatic
      ? tint(0, 0, 0.85)
      : shiftToContrast(roundRgb(hslToRgb({ h: H, s: Math.min(hsl.s, 0.78), l: Math.max(hsl.l, 0.62) })), limeText, TEXT_CONTRAST + EPS, "lighter");
    const series = (h: number, chroma: number, l: number) => shiftToContrast(tint(h, chroma, l), lift, UI_CONTRAST + EPS, "lighter");
    return {
      background: triplet(canvas),
      card: triplet(card),
      popover: triplet(tint(H, 0.022 * k, 0.135)),
      muted: triplet(muted),
      border: triplet(tint(H, 0.02 * k, 0.195)),
      input: triplet(tint(H, 0.02 * k, 0.23)),
      segment: triplet(tint(H, 0.02 * k, 0.26)),
      foreground: triplet(ink),
      "muted-foreground": triplet(shiftToContrast(tint(H, 0.03 * k, 0.68), lift, TEXT_CONTRAST + EPS, "lighter")),
      hairline: triplet(ink, 0.07),
      "ink-2": triplet(ink, 0.74),
      "ink-3": triplet(ink, inkAlpha(ink, [canvas, glass, muted], 0.58)),
      g1: triplet(glassInk, 0.075),
      g2: triplet(glassInk, 0.022),
      chip: triplet(glassInk, 0.07),
      "chip-hover": triplet(glassInk, 0.12),
      line: triplet(glassInk, 0.08),
      tip: triplet(tint(H, 0.03 * k, 0.085), 0.8),
      shadow: triplet(tint(H, 0.04 * k, 0.03)),
      primary: triplet(primary),
      "primary-foreground": triplet(deepInk),
      accent: triplet(accent),
      "accent-foreground": triplet(shiftToContrast(base, accent, TEXT_CONTRAST + EPS, "lighter")),
      ring: triplet(line),
      anchor: triplet(cream),
      "anchor-foreground": triplet(deepInk),
      "anchor-dot": triplet(achromatic ? tint(0, 0, 0.35) : shiftToContrast(base, cream, UI_CONTRAST + EPS, "darker")),
      "anchor-muted": triplet(tint(H, 0.03 * k, 0.4)),
      "anchor-border": triplet(tint(H, 0.03 * k, 0.84)),
      lime: triplet(lime),
      "lime-soft": triplet(tint(H, 0.06 * k, 0.18)),
      "lime-foreground": triplet(achromatic ? parseHex(ON_FILL_DARK)! : limeText),
      "lime-line": triplet(line),
      olive: triplet(tint(H + 18, 0.2 * k, 0.62)),
      "olive-soft": triplet(tint(H + 18, 0.05 * k, 0.16)),
      mint: triplet(tint(H - 4, 0.18 * k, 0.6)),
      violet: triplet(tint(SLATE, 0.12, 0.76)),
      "chart-1": triplet(line),
      "chart-2": triplet(series(H, 0.22 * k, 0.72)),
      "chart-3": triplet(series(H + 15, 0.28 * k, 0.64)),
      "chart-4": triplet(series(SLATE, 0.12, 0.72)),
      "chart-5": triplet(series(H + 35, 0.24 * k, 0.64)),
      "chart-6": triplet(series(H, 0.05 * k, 0.62)),
      "chart-muted": triplet(tint(H, 0.03 * k, 0.48)),
      tooltip: triplet(tint(H, 0.04 * k, 0.18)),
      "tooltip-foreground": triplet(tint(H, 0.02 * k, 0.96)),
      blob1: triplet(base, achromatic ? 0 : SKY_TINT_MAX),
      blob2: triplet(tint(H + 28, 0.5 * k, 0.6), 0.05 * k),
      blob3: triplet(tint(H - 30, 0.35 * k, 0.6), 0.04 * k),
      orb1: triplet(tint(H, 0.32 * k, 0.78)),
      orb2: triplet(tint(H + 30, 0.24 * k, 0.82)),
      orb3: triplet(tint(SLATE, 0.12, 0.84)),
    };
  };

  return { light: light(), dark: dark() };
}

/**
 * The smallest alpha (from `start` up) at which `ink` reads at 4.5:1 on
 * every one of `surfaces` - the quiet meta text (ink-3) stays as quiet as
 * contrast allows.
 */
function inkAlpha(ink: Rgb, surfaces: Rgb[], start: number): number {
  for (let a = start; a < 1; a += 0.01) {
    if (surfaces.every((s) => contrast(roundRgb(composite(ink, a, s)), s) >= TEXT_CONTRAST + EPS)) {
      return Math.round(a * 100) / 100;
    }
  }
  return 1;
}

/**
 * The brand for an e-mail (white page, light theme): the button fill with
 * its text colour, link text, and the deep brand-hued ink + cream for the
 * hero band - a mail gets the panel's calm theme, never a big saturated
 * block (the brand itself stays on the thin accent line and the button).
 */
export function brandEmailTone(
  hex: string | null | undefined
): { fill: string; onFill: string; text: string; deep: string; onDeep: string } | null {
  const palette = brandPalette(hex);
  const theme = brandTheme(hex);
  if (!palette || !theme) return null;
  const hexOf = (v: string) => toHex(parseTriplet(v)!.rgb);
  return {
    fill: palette.light.fill,
    onFill: palette.light.onFill,
    text: palette.light.text,
    deep: hexOf(theme.light.anchor),
    onDeep: hexOf(theme.light["anchor-foreground"]),
  };
}

/**
 * The CSS variables the panel's brand rules read (globals.css, "Client
 * brand"): `--client-accent` (the stored colour, for the few decorative
 * spots that show it as is) and every theme token per theme, `--bl-*` for
 * light and `--bd-*` for dark - HSL triplets built only from parsed
 * numbers, so a value from the database can never smuggle anything else
 * into a style attribute. Null when there is no valid colour.
 */
export function brandCssVariables(hex: string | null | undefined): Record<string, string> | null {
  const theme = brandTheme(hex);
  if (!theme) return null;
  const vars: Record<string, string> = { "--client-accent": toHex(parseHex(hex!)!) };
  for (const token of THEME_TOKENS) {
    vars[`--bl-${token}`] = theme.light[token];
    vars[`--bd-${token}`] = theme.dark[token];
  }
  return vars;
}

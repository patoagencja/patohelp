// How a client's logo should sit on the panel's header glass, decided once
// per logo URL from the image itself (lib/branding/logo-look-fetch.ts reads
// the bytes and caches the answer; this file only looks at them).
//
// Most uploaded logos are drawn for a white page. On the dark theme a black
// wordmark vanishes, and a white sticker plate behind it looks clunky - so
// the logo is classified and the header picks a treatment per theme: a dark
// monochrome logo turns white (CSS `brightness(0) invert(1)`), a light one
// turns dark on the light theme, a colourful one that can't be read on dark
// is inverted with its hues kept (`invert(1) hue-rotate(180deg)`), a logo
// on its own opaque white box is inverted so the box melts into the dark
// glass. Only when nothing is known (the host blocks us, a JPEG) does the
// dark theme fall back to a small, subtle plate.
//
// Import-free and pure (the inflate step is passed in): the unit tests run
// it under Node's type stripping, the header and the settings preview import
// its types and treatment mapping.

export type LogoTone = "dark" | "light" | "colour";

/** What the header needs to know about a logo (JSON, cached per URL). */
export interface LogoLook {
  /** Dark monochrome (black / one dark ink), light monochrome, or colour. */
  tone: LogoTone;
  /** Reads on the dark header glass as it is. */
  onDark: boolean;
  /** Reads on the light header glass as it is. */
  onLight: boolean;
  /** No transparency: the image paints its own background. */
  opaque: boolean;
  /** ...and that background is light (a logo on a white box). */
  lightBox?: boolean;
  /** An SVG that switches its own colours for dark mode (prefers-color-scheme). */
  adaptive?: boolean;
  /** Intrinsic size (pixels, or SVG viewBox units): the header reserves the box. */
  width: number | null;
  height: number | null;
  /** What was read: a bitmap can be too small for sharp hi-DPI screens. */
  format?: "png" | "svg";
}

export type LightTreatment = "none" | "darken" | "invert";
export type DarkTreatment = "none" | "white" | "invert" | "box" | "plate";

export interface LogoTreatment {
  light: LightTreatment;
  dark: DarkTreatment;
}

/**
 * Per theme: what to do with the logo. Unknown (null) keeps it as it is on
 * the light glass and gives it the small plate on the dark one - the only
 * case a plate is used.
 */
export function logoTreatment(look: LogoLook | null | undefined): LogoTreatment {
  if (!look) return { light: "none", dark: "plate" };
  if (look.adaptive) return { light: "none", dark: "none" };
  if (look.opaque) {
    // A logo on its own white box: inverted so the box turns as dark as
    // the glass; any other opaque image (a badge, a photo) reads anywhere.
    return look.lightBox ? { light: "none", dark: "box" } : { light: "none", dark: "none" };
  }
  if (look.tone === "dark") return { light: "none", dark: "white" };
  if (look.tone === "light") return { light: "darken", dark: "none" };
  return { light: look.onLight ? "none" : "invert", dark: look.onDark ? "none" : "invert" };
}

// ---------------------------------------------------------------------------
// Colour helpers (local copies: this file stays import-free)

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function luminance({ r, g, b }: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// The header glass at its darkest (light theme: the warm canvas) and its
// lightest (dark theme: frosted glass) - lib/branding/palette.ts.
const LIGHT_GLASS: Rgb = { r: 245, g: 243, b: 238 };
const DARK_GLASS: Rgb = { r: 42, g: 43, b: 46 };
/** A logo's ink "reads" on a surface from this ratio (large, bold shapes). */
const READS = 2.2;
/** Share of the ink that must read / be of one kind. */
const MOST = 0.85;
const MONO = 0.9;
/** Ink darker than this is "dark" (about #7c7c7c), lighter than LIGHT_INK "light". */
const DARK_INK = 0.2;
const LIGHT_INK = 0.5;
/** RGB spread from which a pixel counts as coloured, not grey. */
const CHROMA = 0.2;

interface InkStats {
  total: number;
  dark: number;
  light: number;
  chroma: number;
  onDark: number;
  onLight: number;
}

function newStats(): InkStats {
  return { total: 0, dark: 0, light: 0, chroma: 0, onDark: 0, onLight: 0 };
}

function addInk(s: InkStats, c: Rgb, weight: number): void {
  const l = luminance(c);
  const spread = (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / 255;
  s.total += weight;
  if (l < DARK_INK) s.dark += weight;
  else if (l > LIGHT_INK) s.light += weight;
  if (spread >= CHROMA && l > 0.02) s.chroma += weight;
  if (contrast(c, DARK_GLASS) >= READS) s.onDark += weight;
  if (contrast(c, LIGHT_GLASS) >= READS) s.onLight += weight;
}

function verdict(s: InkStats): Pick<LogoLook, "tone" | "onDark" | "onLight"> | null {
  if (s.total <= 0) return null;
  const f = (v: number) => v / s.total;
  const grey = f(s.chroma) < 0.06;
  const tone: LogoTone = grey && f(s.dark) >= MONO ? "dark" : grey && f(s.light) >= MONO ? "light" : "colour";
  // Logos are drawn for white pages: on the light glass only a mostly-light
  // logo (made for dark backgrounds) counts as unreadable. On the dark glass
  // any sizeable part that vanishes (usually the name) does.
  return { tone, onDark: f(s.onDark) >= MOST, onLight: f(s.onLight) >= MOST || f(s.light) < 0.5 };
}

// ---------------------------------------------------------------------------
// PNG

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, row by row. */
  data: Uint8Array;
}

/** zlib inflate with an output cap (node:zlib inflateSync in production). */
export type Inflate = (data: Uint8Array, maxOutputLength: number) => Uint8Array;

/** Bigger logos are not decoded (the plate fallback applies). */
export const MAX_LOGO_PIXELS = 4_000_000;

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const tag = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
// Adam7 passes: x0, y0, dx, dy.
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

function unfilter(type: number, line: Uint8Array, prev: Uint8Array, bpp: number): boolean {
  const n = line.length;
  switch (type) {
    case 0:
      return true;
    case 1:
      for (let i = bpp; i < n; i++) line[i] = (line[i] + line[i - bpp]) & 255;
      return true;
    case 2:
      for (let i = 0; i < n; i++) line[i] = (line[i] + prev[i]) & 255;
      return true;
    case 3:
      for (let i = 0; i < n; i++) line[i] = (line[i] + (((i >= bpp ? line[i - bpp] : 0) + prev[i]) >> 1)) & 255;
      return true;
    case 4:
      for (let i = 0; i < n; i++) {
        const a = i >= bpp ? line[i - bpp] : 0;
        const b = prev[i];
        const c = i >= bpp ? prev[i - bpp] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        line[i] = (line[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      return true;
    default:
      return false;
  }
}

/**
 * Decode a PNG to RGBA (every colour type and bit depth, palette + tRNS
 * transparency, Adam7). Null for anything that isn't a well-formed PNG
 * within MAX_LOGO_PIXELS.
 */
export function decodePng(bytes: Uint8Array, inflate: Inflate): RgbaImage | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 45 || !signature.every((v, i) => bytes[i] === v)) return null;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = -1;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  for (let pos = 8; pos + 12 <= bytes.length; ) {
    const len = u32(bytes, pos);
    const name = tag(bytes, pos + 4);
    const start = pos + 8;
    if (start + len + 4 > bytes.length) break;
    const data = bytes.subarray(start, start + len);
    if (name === "IHDR") {
      if (len < 13 || data[10] !== 0 || data[11] !== 0) return null;
      width = u32(data, 0);
      height = u32(data, 4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
    } else if (name === "PLTE") palette = data;
    else if (name === "tRNS") trns = data;
    else if (name === "IDAT") idat.push(data);
    else if (name === "IEND") break;
    pos = start + len + 4;
  }
  const channels = CHANNELS[type];
  if (!channels || !DEPTHS[type].includes(depth) || interlace > 1) return null;
  if (!width || !height || width * height > MAX_LOGO_PIXELS || !idat.length) return null;
  if (type === 3 && !palette) return null;

  const bits = channels * depth;
  const bpp = Math.max(1, bits >> 3);
  const passes = interlace ? ADAM7 : [[0, 0, 1, 1]];
  const size = (x0: number, y0: number, dx: number, dy: number) => ({
    w: Math.ceil((width - x0) / dx),
    h: Math.ceil((height - y0) / dy),
  });
  let expected = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const { w, h } = size(x0, y0, dx, dy);
    if (w > 0 && h > 0) expected += h * (1 + Math.ceil((w * bits) / 8));
  }
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of idat) {
    joined.set(c, offset);
    offset += c.length;
  }
  let raw: Uint8Array;
  try {
    raw = inflate(joined, expected);
  } catch {
    return null;
  }
  if (raw.length < expected) return null;

  const max = (1 << depth) - 1;
  const sample = (line: Uint8Array, i: number): number => {
    if (depth === 8) return line[i];
    if (depth === 16) return line[2 * i];
    const bit = i * depth;
    return (line[bit >> 3] >> (8 - depth - (bit & 7))) & max;
  };
  const full16 = (line: Uint8Array, i: number) => (depth === 16 ? (line[2 * i] << 8) | line[2 * i + 1] : sample(line, i));
  const trnsKey = (i: number) => (trns && trns.length >= 2 * (i + 1) ? (trns[2 * i] << 8) | trns[2 * i + 1] : -1);
  const scale = (v: number) => (depth < 8 ? Math.round((v * 255) / max) : v);

  const out = new Uint8Array(width * height * 4);
  let rp = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const { w, h } = size(x0, y0, dx, dy);
    if (w <= 0 || h <= 0) continue;
    const rowBytes = Math.ceil((w * bits) / 8);
    let prev = new Uint8Array(rowBytes);
    for (let y = 0; y < h; y++) {
      const filter = raw[rp];
      const line = raw.slice(rp + 1, rp + 1 + rowBytes);
      rp += 1 + rowBytes;
      if (!unfilter(filter, line, prev, bpp)) return null;
      for (let x = 0; x < w; x++) {
        let r: number;
        let g: number;
        let b: number;
        let a = 255;
        if (type === 0) {
          r = g = b = scale(sample(line, x));
          if (trnsKey(0) === full16(line, x)) a = 0;
        } else if (type === 2) {
          r = sample(line, 3 * x);
          g = sample(line, 3 * x + 1);
          b = sample(line, 3 * x + 2);
          if (trns && trnsKey(0) === full16(line, 3 * x) && trnsKey(1) === full16(line, 3 * x + 1) && trnsKey(2) === full16(line, 3 * x + 2)) a = 0;
        } else if (type === 3) {
          const idx = sample(line, x);
          r = palette![3 * idx] ?? 0;
          g = palette![3 * idx + 1] ?? 0;
          b = palette![3 * idx + 2] ?? 0;
          if (trns && idx < trns.length) a = trns[idx];
        } else if (type === 4) {
          r = g = b = sample(line, 2 * x);
          a = sample(line, 2 * x + 1);
        } else {
          r = sample(line, 4 * x);
          g = sample(line, 4 * x + 1);
          b = sample(line, 4 * x + 2);
          a = sample(line, 4 * x + 3);
        }
        const o = ((y0 + y * dy) * width + (x0 + x * dx)) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = a;
      }
      prev = line;
    }
  }
  return { width, height, data: out };
}

/** Pixels sampled at most (evenly strided) to classify a big image. */
const SAMPLE_PIXELS = 160_000;

/** Classify decoded pixels. Null when the image has no visible ink. */
export function classifyImage(img: RgbaImage): LogoLook | null {
  const { width, height, data } = img;
  const n = width * height;
  if (!n) return null;
  const step = Math.max(1, Math.floor(n / SAMPLE_PIXELS));
  let seen = 0;
  let solid = 0;
  for (let p = 0; p < n; p += step) {
    seen++;
    if (data[p * 4 + 3] >= 250) solid++;
  }
  const opaque = solid / seen >= 0.97;

  // An opaque image: is it a logo on a plain box (find the box colour on
  // the border) or a picture?
  let box: Rgb | null = null;
  if (opaque) {
    const edge: Rgb[] = [];
    const take = (x: number, y: number) => {
      const o = (y * width + x) * 4;
      edge.push({ r: data[o], g: data[o + 1], b: data[o + 2] });
    };
    const xs = Math.max(1, Math.floor(width / 200));
    const ys = Math.max(1, Math.floor(height / 200));
    for (let x = 0; x < width; x += xs) {
      take(x, 0);
      take(x, height - 1);
    }
    for (let y = 0; y < height; y += ys) {
      take(0, y);
      take(width - 1, y);
    }
    const avg = edge.reduce((m, c) => ({ r: m.r + c.r / edge.length, g: m.g + c.g / edge.length, b: m.b + c.b / edge.length }), { r: 0, g: 0, b: 0 });
    const near = edge.filter((c) => distance(c, avg) <= 28).length / edge.length;
    if (near < 0.8) return { tone: "colour", onDark: true, onLight: true, opaque: true, width, height };
    box = avg;
  }

  const stats = newStats();
  for (let p = 0; p < n; p += step) {
    const o = p * 4;
    const a = data[o + 3] / 255;
    if (a < 0.25) continue;
    const c = { r: data[o], g: data[o + 1], b: data[o + 2] };
    if (box && distance(c, box) < 40) continue;
    addInk(stats, c, a);
  }
  const v = verdict(stats);
  if (!v) return box ? { tone: "colour", onDark: true, onLight: true, opaque: true, width, height } : null;
  return {
    ...v,
    opaque,
    ...(box ? { lightBox: luminance(box) > 0.5 } : {}),
    width,
    height,
  };
}

function distance(a: Rgb, b: Rgb): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

// ---------------------------------------------------------------------------
// SVG

const NAMED: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  navy: "#000080",
  maroon: "#800000",
  olive: "#808000",
  teal: "#008080",
  lime: "#00ff00",
  aqua: "#00ffff",
  fuchsia: "#ff00ff",
  darkgray: "#a9a9a9",
  darkgrey: "#a9a9a9",
  dimgray: "#696969",
  dimgrey: "#696969",
  lightgray: "#d3d3d3",
  lightgrey: "#d3d3d3",
  whitesmoke: "#f5f5f5",
};

function hexRgb(hex: string): Rgb | null {
  const h = hex.slice(1);
  if (/^[0-9a-f]{3,4}$/i.test(h)) {
    if (h.length === 4 && h[3] === "0") return null;
    return { r: parseInt(h[0] + h[0], 16), g: parseInt(h[1] + h[1], 16), b: parseInt(h[2] + h[2], 16) };
  }
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) {
    if (h.length === 8 && h.slice(6) === "00") return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  return null;
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return { r: Math.round(f(0) * 255), g: Math.round(f(8) * 255), b: Math.round(f(4) * 255) };
}

/** A CSS colour as an SVG paints it; null for none / gradients / invisible. */
export function parseCssColor(raw: string): Rgb | null {
  const v = raw.trim().toLowerCase().replace(/\s*!important$/, "");
  if (!v || v === "none" || v === "transparent" || v.startsWith("url(") || v === "inherit") return null;
  if (v === "currentcolor") return { r: 0, g: 0, b: 0 };
  if (v.startsWith("#")) return hexRgb(v);
  const fn = /^(rgba?|hsla?)\(\s*([^)]*)\)$/.exec(v);
  if (fn) {
    const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const alpha = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    if (!(alpha > 0)) return null;
    if (fn[1].startsWith("rgb")) {
      const ch = (p: string) => Math.round(Math.min(255, Math.max(0, p.endsWith("%") ? (parseFloat(p) * 255) / 100 : parseFloat(p))));
      const [r, g, b] = parts.slice(0, 3).map(ch);
      return [r, g, b].every(Number.isFinite) ? { r, g, b } : null;
    }
    const h = parseFloat(parts[0]);
    const s = parseFloat(parts[1]) / 100;
    const l = parseFloat(parts[2]) / 100;
    return [h, s, l].every(Number.isFinite) ? hslToRgb(((h % 360) + 360) % 360, s, l) : null;
  }
  return NAMED[v] ? hexRgb(NAMED[v]) : null;
}

/** "0 0 170 48" / width + height of the root <svg>, else nulls. */
function svgSize(text: string): { width: number | null; height: number | null } {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "";
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(root)?.[1];
  const vb = attr("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { width: vb[2], height: vb[3] };
  const num = (v?: string) => (v && /^\s*\d*\.?\d+\s*(px)?\s*$/.test(v) ? parseFloat(v) : null);
  return { width: num(attr("width")), height: num(attr("height")) };
}

/** A PNG embedded as a data URI (an "SVG" that only wraps a bitmap). */
export function embeddedPng(text: string): Uint8Array | null {
  const m = /href\s*=\s*["']data:image\/png;base64,([a-z0-9+/=\s]+)["']/i.exec(text);
  if (!m) return null;
  try {
    const bin = atob(m[1].replace(/\s+/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Classify an SVG logo from the colours it paints with: fill / stroke /
 * stop-color attributes and CSS (masks, clip paths and filters don't paint),
 * plus SVG's default black for shapes that set no fill at all. Null when it
 * isn't an SVG or paints nothing we can read.
 */
export function classifySvg(text: string): LogoLook | null {
  if (!/<svg[\s>]/i.test(text)) return null;
  const { width, height } = svgSize(text);
  if (/prefers-color-scheme/i.test(text)) {
    return { tone: "colour", onDark: true, onLight: true, opaque: false, adaptive: true, width, height };
  }
  const body = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(mask|clipPath|filter)\b[\s\S]*?<\/\1\s*>/gi, "");
  const stats = newStats();
  const add = (raw: string) => {
    const c = parseCssColor(raw);
    if (c) addInk(stats, c, 1);
  };
  for (const m of body.matchAll(/\s(?:fill|stroke|stop-color)\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  for (const m of body.matchAll(/(?:^|[;{\s"'])(?:fill|stroke|stop-color)\s*:\s*([^;}"'<]+)/gi)) add(m[1]);
  // Shapes with no fill of their own, under no group or stylesheet that
  // sets one, are painted black.
  const groupFill = /<(?:svg|g)\b[^>]*\sfill\s*=/i.test(body) || /<style[\s\S]*?(?:fill)\s*:/i.test(body);
  const shapes = body.match(/<(?:path|rect|circle|ellipse|polygon|polyline|line|text|use)\b[^>]*>/gi) ?? [];
  if (!groupFill && shapes.some((s) => !/\s(?:fill|style|class)\s*=/i.test(s))) addInk(stats, { r: 0, g: 0, b: 0 }, 1);
  const v = verdict(stats);
  return v ? { ...v, opaque: false, width, height } : null;
}

/**
 * The answer for raw logo bytes: PNG and SVG are read; other formats (JPEG,
 * WebP, GIF, ICO) and anything unreadable give null - the safe fallback.
 */
export function classifyLogoBytes(bytes: Uint8Array, inflate: Inflate): LogoLook | null {
  const png = decodePng(bytes, inflate);
  if (png) {
    const look = classifyImage(png);
    return look ? { ...look, format: "png" } : null;
  }
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, Math.min(bytes.length, 2 * 1024 * 1024)));
  if (!/^\s*(?:\uFEFF)?(?:<\?xml[\s\S]*?\?>\s*)?(?:(?:<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*<svg[\s>]/i.test(head)) return null;
  const vector = classifySvg(head);
  if (vector) return { ...vector, format: "svg" };
  const inner = embeddedPng(head);
  const bitmap = inner ? decodePng(inner, inflate) : null;
  const look = bitmap ? classifyImage(bitmap) : null;
  // Sized by the SVG, sharp only as far as the bitmap inside allows.
  return look ? { ...look, ...svgSize(head), format: "png" } : null;
}

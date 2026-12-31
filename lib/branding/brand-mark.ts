// The client's own mark as a faint background watermark: a one-colour
// silhouette of their app icon (or logo), painted with the theme's ink
// through a CSS mask. The silhouette is computed here from the decoded
// pixels - an app icon is usually a glyph on a coloured plate, and its alpha
// alone would be a blank square - and handed to the page as a small PNG
// data URI, so the browser never fetches the client's (cross-origin, often
// CORS-less) image for the mask.
//
// Import-free and pure (decoding lives in logo-look.ts, compression is passed
// in): the unit tests run it under Node's type stripping.

import type { RgbaImage } from "./logo-look";

/** One channel of coverage, 0-255, row by row. */
export interface AlphaMask {
  width: number;
  height: number;
  alpha: Uint8Array;
}

/** What the page paints: a data URI for mask-image and its proportions. */
export interface BrandMark {
  src: string;
  width: number;
  height: number;
  /** Share of its box the shape covers (0-1); null when unknown (SVG). */
  ink: number | null;
}

/**
 * The mask is kept small - it rides along in every page's HTML: a pixel
 * budget of a 160 px square, so a long wordmark keeps enough width for its
 * strokes, but never more than MARK_MAX_SIDE across.
 */
export const MARK_MAX_AREA = 160 * 160;
export const MARK_MAX_SIDE = 400;

/** Mean coverage of a mask, 0-1. */
export function maskInk(mask: AlphaMask): number {
  let sum = 0;
  for (let i = 0; i < mask.alpha.length; i++) sum += mask.alpha[i];
  return mask.alpha.length ? Math.round((sum / mask.alpha.length / 255) * 100) / 100 : 0;
}

/**
 * Opacity multiplier that makes every mark read equally faint: a solid
 * monogram fills most of its box and looks like a grey patch at the opacity
 * a wordmark's thin strokes need to show at all. 1 for a mark covering about
 * two thirds of its box (and for unknown ones), up to 1.4 for airy marks,
 * down to 0.8 for nearly solid ones.
 */
export function markWeight(ink: number | null): number {
  if (ink === null || !(ink > 0)) return 1;
  return Math.round(Math.min(1.4, Math.max(0.8, Math.sqrt(0.65 / ink))) * 100) / 100;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const dist = (a: Rgb, b: Rgb) => Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);

/** The colour most opaque pixels share (4-bit buckets), with its share. */
function dominant(img: RgbaImage, step: number): { colour: Rgb; share: number; opaque: number } | null {
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opaque = 0;
  const { data } = img;
  for (let p = 0; p < img.width * img.height; p += step) {
    const o = p * 4;
    if (data[o + 3] < 230) continue;
    opaque++;
    const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
    const c = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    c.n++;
    c.r += data[o];
    c.g += data[o + 1];
    c.b += data[o + 2];
    counts.set(key, c);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  if (!best || !opaque) return null;
  return { colour: { r: best.r / best.n, g: best.g / best.n, b: best.b / best.n }, share: best.n / opaque, opaque };
}

/**
 * The mark's shape, without whatever it stands on: on transparency, the
 * painted pixels; on a plate (an app icon's coloured square or circle, or an
 * opaque box), the pixels that differ from the plate's colour - softly, so
 * anti-aliased edges stay smooth. Cropped to the shape with a little air and
 * scaled down to the pixel budget. Null when no clear shape is left (a
 * photo, a glyph in the plate's own colour).
 */
export function silhouetteMask(img: RgbaImage): AlphaMask | null {
  const { width: w, height: h, data } = img;
  const n = w * h;
  if (!n) return null;
  const step = Math.max(1, Math.floor(n / 120_000));

  // What does the image stand on? Look at its edge first.
  let clear = 0;
  let edges = 0;
  const edge: Rgb[] = [];
  const take = (x: number, y: number) => {
    const o = (y * w + x) * 4;
    edges++;
    if (data[o + 3] < 26) clear++;
    else edge.push({ r: data[o], g: data[o + 1], b: data[o + 2] });
  };
  for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 160))) {
    take(x, 0);
    take(x, h - 1);
  }
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 160))) {
    take(0, y);
    take(w - 1, y);
  }

  let plate: Rgb | null = null;
  if (clear / edges < 0.6) {
    // An opaque box: its edge colour is the plate, if it is one colour.
    const avg = edge.reduce((m, c) => ({ r: m.r + c.r / edge.length, g: m.g + c.g / edge.length, b: m.b + c.b / edge.length }), { r: 0, g: 0, b: 0 });
    if (edge.filter((c) => dist(c, avg) <= 30).length / edge.length < 0.8) return null;
    plate = avg;
  } else {
    // On transparency - but an app icon often has a coloured plate inside
    // (rounded square, circle) with the glyph on it: one colour over most of
    // the painted area, a clearly different one for the rest. A painted
    // area of (almost) one colour is the mark itself, not a plate.
    const dom = dominant(img, step);
    const seen = Math.ceil(n / step);
    if (dom && dom.opaque / seen >= 0.35 && dom.share >= 0.45 && dom.share <= 0.92) plate = dom.colour;
  }

  const alpha = new Uint8Array(n);
  let covered = 0;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const o = p * 4;
      let m = data[o + 3] / 255;
      if (plate) {
        const d = dist({ r: data[o], g: data[o + 1], b: data[o + 2] }, plate);
        m *= Math.min(1, Math.max(0, (d - 36) / 72));
      }
      const v = Math.round(m * 255);
      alpha[p] = v;
      if (v > 24) {
        covered++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const share = covered / n;
  if (maxX < 0 || share < 0.01 || share > 0.9) return null;

  // Crop to the shape with ~4% air, then scale down (box filter).
  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.04);
  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const cw = Math.min(w, maxX + pad + 1) - x0;
  const ch = Math.min(h, maxY + pad + 1) - y0;
  const scale = Math.min(1, Math.sqrt(MARK_MAX_AREA / (cw * ch)), MARK_MAX_SIDE / Math.max(cw, ch));
  const ow = Math.max(1, Math.round(cw * scale));
  const oh = Math.max(1, Math.round(ch * scale));
  const out = new Uint8Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    const sy0 = y0 + Math.floor((y * ch) / oh);
    const sy1 = Math.max(sy0 + 1, y0 + Math.floor(((y + 1) * ch) / oh));
    for (let x = 0; x < ow; x++) {
      const sx0 = x0 + Math.floor((x * cw) / ow);
      const sx1 = Math.max(sx0 + 1, x0 + Math.floor(((x + 1) * cw) / ow));
      let sum = 0;
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) sum += alpha[sy * w + sx];
      out[y * ow + x] = Math.round(sum / ((sy1 - sy0) * (sx1 - sx0)));
    }
  }
  return { width: ow, height: oh, alpha: out };
}

// ---------------------------------------------------------------------------
// PNG out (grey + alpha, 8 bit)

/** zlib deflate (node:zlib deflateSync in production). */
export type Deflate = (data: Uint8Array) => Uint8Array;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** The mask as a PNG: black, its coverage in the alpha channel. */
export function encodeMaskPng(mask: AlphaMask, deflate: Deflate): Uint8Array {
  const { width, height, alpha } = mask;
  const raw = new Uint8Array(height * (1 + width * 2));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 2);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) raw[row + 1 + x * 2 + 1] = alpha[y * width + x];
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 4; // grey + alpha
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflate(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// SVG marks

/** Bigger SVG files are not inlined into every page. */
export const SVG_MARK_MAX = 48 * 1024;

/**
 * An SVG mark usable as a mask as it is (its painted shapes are the
 * silhouette): small enough to inline, and not drawn on a full-size
 * background rectangle (that would mask out a blank box). Null otherwise.
 */
export function svgMarkSource(text: string): { svg: string; width: number; height: number } | null {
  if (text.length > SVG_MARK_MAX || !/<svg[\s>]/i.test(text)) return null;
  const root = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "";
  const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  const vb = attr(root, "viewBox")?.trim().split(/[\s,]+/).map(Number);
  const width = vb && vb.length === 4 && vb[2] > 0 ? vb[2] : parseFloat(attr(root, "width") ?? "");
  const height = vb && vb.length === 4 && vb[3] > 0 ? vb[3] : parseFloat(attr(root, "height") ?? "");
  if (!(width > 0) || !(height > 0)) return null;
  // A background: a rect (or the first path) covering the whole canvas.
  const firstRect = /<rect\b[^>]*>/i.exec(text.replace(/<(mask|clipPath|defs)\b[\s\S]*?<\/\1\s*>/gi, ""))?.[0];
  if (firstRect) {
    const rw = attr(firstRect, "width");
    const rh = attr(firstRect, "height");
    const full = (v: string | undefined, size: number) => v === "100%" || (v !== undefined && parseFloat(v) >= size * 0.98);
    if (full(rw, width) && full(rh, height)) return null;
  }
  return { svg: text, width, height };
}

import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";

import {
  classifyImage,
  classifyLogoBytes,
  classifySvg,
  decodePng,
  logoTreatment,
  parseCssColor,
  type Inflate,
} from "./logo-look.ts";

const inflate: Inflate = (data, max) => new Uint8Array(inflateSync(data, { maxOutputLength: Math.max(64, max) }));

type Px = [number, number, number, number];

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (name: string, data: number[] | Uint8Array) => [
  ...be32(data.length),
  ...Array.from(name, (c) => c.charCodeAt(0)),
  ...Array.from(data),
  0, 0, 0, 0, // CRC: not checked by the reader
];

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

/**
 * A PNG from a pixel function. `pack` turns one pixel into the stored
 * samples for the colour type; rows are written with filter 0, or the
 * filter given (Sub for every row exercises the unfilter path).
 */
function png(opts: {
  width: number;
  height: number;
  type: 0 | 2 | 3 | 4 | 6;
  depth?: number;
  interlace?: boolean;
  plte?: number[];
  trns?: number[];
  filter?: 0 | 1 | 2;
  pack: (x: number, y: number) => number[];
}): Uint8Array {
  const { width, height, type, depth = 8, interlace = false } = opts;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const bits = channels * depth;
  const passes = interlace ? ADAM7 : [[0, 0, 1, 1]];
  const raw: number[] = [];
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((width - x0) / dx);
    const ph = Math.ceil((height - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const rowBytes = Math.ceil((pw * bits) / 8);
    let prevRow = new Array<number>(rowBytes).fill(0);
    for (let y = 0; y < ph; y++) {
      const row = new Array<number>(rowBytes).fill(0);
      let bit = 0;
      for (let x = 0; x < pw; x++) {
        for (const s of opts.pack(x0 + x * dx, y0 + y * dy)) {
          if (depth === 8) row[bit >> 3] = s;
          else if (depth === 16) {
            row[bit >> 3] = (s >> 8) & 255;
            row[(bit >> 3) + 1] = s & 255;
          } else row[bit >> 3] |= s << (8 - depth - (bit & 7));
          bit += depth;
        }
      }
      const f = opts.filter ?? 0;
      const bpp = Math.max(1, bits >> 3);
      const enc = row.map((v, i) => (f === 1 ? (v - (i >= bpp ? row[i - bpp] : 0)) & 255 : f === 2 ? (v - prevRow[i]) & 255 : v));
      raw.push(f, ...enc);
      prevRow = row;
    }
  }
  const ihdr = [...be32(width), ...be32(height), depth, type, 0, 0, interlace ? 1 : 0];
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", ihdr),
    ...(opts.plte ? chunk("PLTE", opts.plte) : []),
    ...(opts.trns ? chunk("tRNS", opts.trns) : []),
    ...chunk("IDAT", deflateSync(Buffer.from(raw))),
    ...chunk("IEND", []),
  ]);
}

/** A "wordmark": ink in a band of letters, transparent around them. */
const letters = (x: number, y: number, w: number, h: number) => y > h * 0.25 && y < h * 0.75 && x % 9 < 6 && x < w - 4;

const rgba = (w: number, h: number, ink: (x: number, y: number) => Px | null) =>
  png({ width: w, height: h, type: 6, pack: (x, y) => ink(x, y) ?? [0, 0, 0, 0] });

test("decodes RGBA, keeps alpha and every pixel in place", () => {
  const img = decodePng(rgba(5, 3, (x, y) => [x * 50, y * 100, 7, x === 0 ? 0 : 255]), inflate)!;
  assert.equal(img.width, 5);
  assert.equal(img.height, 3);
  assert.deepEqual(Array.from(img.data.subarray(0, 8)), [0, 0, 7, 0, 50, 0, 7, 255]);
  const o = (2 * 5 + 4) * 4;
  assert.deepEqual(Array.from(img.data.subarray(o, o + 4)), [200, 200, 7, 255]);
});

test("Sub / Up filters, 16-bit, grey + alpha and interlaced images decode to the same pixels", () => {
  const ink = (x: number, y: number): Px => [(x * 37) & 255, (y * 53) & 255, (x * y) & 255, (x + y) % 3 ? 255 : 0];
  const plain = decodePng(rgba(13, 11, ink), inflate)!;
  const sub = decodePng(png({ width: 13, height: 11, type: 6, filter: 1, pack: ink }), inflate)!;
  const up = decodePng(png({ width: 13, height: 11, type: 6, filter: 2, pack: ink }), inflate)!;
  const adam = decodePng(png({ width: 13, height: 11, type: 6, interlace: true, pack: ink }), inflate)!;
  const deep = decodePng(
    png({ width: 13, height: 11, type: 6, depth: 16, pack: (x, y) => ink(x, y).map((v) => v * 257) }),
    inflate
  )!;
  assert.deepEqual(sub.data, plain.data);
  assert.deepEqual(up.data, plain.data);
  assert.deepEqual(adam.data, plain.data);
  assert.deepEqual(deep.data, plain.data);
  const grey = decodePng(png({ width: 4, height: 1, type: 4, pack: (x) => [x * 60, x === 3 ? 0 : 255] }), inflate)!;
  assert.deepEqual(Array.from(grey.data), [0, 0, 0, 255, 60, 60, 60, 255, 120, 120, 120, 255, 180, 180, 180, 0]);
});

test("palette images with tRNS and low bit depths", () => {
  // 2-bit palette: 0 transparent, 1 black, 2 orange.
  const img = decodePng(
    png({
      width: 6,
      height: 2,
      type: 3,
      depth: 2,
      plte: [255, 255, 255, 0, 0, 0, 243, 122, 32],
      trns: [0],
      pack: (x) => [x % 3],
    }),
    inflate
  )!;
  assert.deepEqual(Array.from(img.data.subarray(0, 12)), [255, 255, 255, 0, 0, 0, 0, 255, 243, 122, 32, 255]);
  // 1-bit grey with a transparent key.
  const bw = decodePng(png({ width: 9, height: 1, type: 0, depth: 1, trns: [0, 1], pack: (x) => [x % 2] }), inflate)!;
  assert.deepEqual(Array.from(bw.data.subarray(0, 8)), [0, 0, 0, 255, 255, 255, 255, 0]);
});

test("anything but a sane PNG is refused", () => {
  assert.equal(decodePng(new Uint8Array([1, 2, 3]), inflate), null);
  const good = rgba(4, 4, () => [0, 0, 0, 255]);
  assert.equal(decodePng(good.subarray(0, 40), inflate), null, "truncated before IDAT");
  const huge = png({ width: 5000, height: 1000, type: 0, pack: () => [0] });
  assert.equal(decodePng(huge, inflate), null, "over the pixel cap");
  assert.equal(classifyLogoBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]), inflate), null, "JPEG: unknown");
});

test("a black wordmark on transparency is dark monochrome: white on the dark theme", () => {
  const look = classifyImage(decodePng(rgba(275, 39, (x, y) => (letters(x, y, 275, 39) ? [0, 0, 0, 255] : null)), inflate)!)!;
  assert.equal(look.tone, "dark");
  assert.equal(look.onDark, false);
  assert.equal(look.onLight, true);
  assert.equal(look.opaque, false);
  assert.equal(look.width, 275);
  assert.equal(look.height, 39);
  assert.deepEqual(logoTreatment(look), { light: "none", dark: "white" });
  // Anti-aliased edges (partial alpha) and a dark grey still count as dark ink.
  const soft = classifyImage(
    decodePng(rgba(60, 20, (x, y) => (letters(x, y, 60, 20) ? [40, 40, 44, x % 9 === 5 ? 90 : 255] : null)), inflate)!
  )!;
  assert.equal(soft.tone, "dark");
});

test("a white logo is light monochrome: darkened on the light theme", () => {
  const look = classifyImage(decodePng(rgba(80, 20, (x, y) => (letters(x, y, 80, 20) ? [255, 255, 255, 255] : null)), inflate)!)!;
  assert.equal(look.tone, "light");
  assert.deepEqual(logoTreatment(look), { light: "darken", dark: "none" });
});

test("colour logos: inverted with their hues only where they can't be read", () => {
  // Dark text + an orange mark: unreadable on dark.
  const mixed = classifyImage(
    decodePng(rgba(90, 30, (x, y) => (x < 30 ? [243, 122, 32, 255] : letters(x, y, 90, 30) ? [30, 30, 50, 255] : null)), inflate)!
  )!;
  assert.equal(mixed.tone, "colour");
  assert.equal(mixed.onDark, false);
  assert.deepEqual(logoTreatment(mixed), { light: "none", dark: "invert" });
  // A bright orange logo reads on both themes as it is.
  const orange = classifyImage(decodePng(rgba(40, 20, (x, y) => (letters(x, y, 40, 20) ? [243, 122, 32, 255] : null)), inflate)!)!;
  assert.equal(orange.tone, "colour");
  assert.deepEqual(logoTreatment(orange), { light: "none", dark: "none" });
});

test("a logo on its own white box melts into the dark glass; a photo stays as it is", () => {
  const boxed = classifyImage(
    decodePng(png({ width: 60, height: 24, type: 2, pack: (x, y) => (letters(x, y, 60, 24) && x > 4 ? [10, 10, 10] : [255, 255, 255]) }), inflate)!
  )!;
  assert.equal(boxed.opaque, true);
  assert.equal(boxed.lightBox, true);
  assert.equal(boxed.tone, "dark");
  assert.deepEqual(logoTreatment(boxed), { light: "none", dark: "box" });
  const photo = classifyImage(decodePng(png({ width: 30, height: 30, type: 2, pack: (x, y) => [(x * 97) & 255, (y * 61) & 255, (x * y * 13) & 255] }), inflate)!)!;
  assert.equal(photo.opaque, true);
  assert.deepEqual(logoTreatment(photo), { light: "none", dark: "none" });
});

test("SVG: colours from attributes and CSS, black by default, masks ignored", () => {
  const black = classifySvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 30"><text x="0" y="24">ORVELLO</text></svg>')!;
  assert.equal(black.tone, "dark");
  assert.equal(black.width, 120);
  assert.equal(black.height, 30);
  const white = classifySvg('<svg viewBox="0 0 10 10"><path fill="#FFF" d="M0 0h10v10z"/></svg>')!;
  assert.equal(white.tone, "light");
  const css = classifySvg(
    '<svg viewBox="0 0 10 10"><style>.a{fill:#e91e63}.b{fill:rgb(34,34,59)}</style><path class="a" d=""/><path class="b" d=""/></svg>'
  )!;
  assert.equal(css.tone, "colour");
  assert.equal(css.onDark, false);
  // The DRE-style mask: white / black only inside <mask>; the shape paints currentColor.
  const masked = classifySvg(
    '<svg viewBox="0 0 300 110" fill="currentColor"><defs><mask id="m"><rect fill="black"/><text fill="white">X</text></mask></defs><rect mask="url(#m)"/></svg>'
  )!;
  assert.equal(masked.tone, "dark");
  // A colourful mark with a pale yellow petal and a dark name: as it is on
  // light, inverted (hues kept) on dark.
  const florenta = classifySvg(
    '<svg viewBox="0 0 196 48"><circle fill="#e91e63"/><circle fill="#ffb300"/><circle fill="#1e88e5"/><text fill="#22223b">Florenta</text></svg>'
  )!;
  assert.deepEqual(logoTreatment(florenta), { light: "none", dark: "invert" });
  // Made for dark backgrounds: white name + a coloured mark.
  const forDark = classifySvg('<svg viewBox="0 0 10 10"><path fill="#fff"/><path fill="#fff"/><path fill="#fafafa"/><path fill="#e91e63"/></svg>')!;
  assert.deepEqual(logoTreatment(forDark), { light: "invert", dark: "none" });
  const adaptive = classifySvg('<svg viewBox="0 0 10 10"><style>@media (prefers-color-scheme:dark){.w{fill:#fff}}</style></svg>')!;
  assert.equal(adaptive.adaptive, true);
  assert.deepEqual(logoTreatment(adaptive), { light: "none", dark: "none" });
  assert.equal(classifySvg("<html><body>soft 404</body></html>"), null);
});

test("an SVG that only wraps a PNG is judged by the PNG", () => {
  const inner = Buffer.from(rgba(30, 10, (x, y) => (letters(x, y, 30, 10) ? [0, 0, 0, 255] : null))).toString("base64");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><image href="data:image/png;base64,${inner}" width="300" height="100"/></svg>`;
  const look = classifyLogoBytes(new TextEncoder().encode(svg), inflate)!;
  assert.equal(look.tone, "dark");
  assert.equal(look.width, 300);
});

test("unknown logos get the small plate on dark only", () => {
  assert.deepEqual(logoTreatment(null), { light: "none", dark: "plate" });
  assert.deepEqual(logoTreatment(undefined), { light: "none", dark: "plate" });
});

test("CSS colours an SVG can paint with", () => {
  assert.deepEqual(parseCssColor("#F37A20"), { r: 243, g: 122, b: 32 });
  assert.deepEqual(parseCssColor("#fff"), { r: 255, g: 255, b: 255 });
  assert.deepEqual(parseCssColor("rgba(10, 20, 30, .5)"), { r: 10, g: 20, b: 30 });
  assert.deepEqual(parseCssColor("rgb(100% 0% 0%)"), { r: 255, g: 0, b: 0 });
  assert.deepEqual(parseCssColor("hsl(120, 100%, 25%)"), { r: 0, g: 128, b: 0 });
  assert.deepEqual(parseCssColor("currentColor"), { r: 0, g: 0, b: 0 });
  assert.deepEqual(parseCssColor("Navy"), { r: 0, g: 0, b: 128 });
  for (const none of ["none", "transparent", "url(#g)", "#0000", "rgba(0,0,0,0)", "papayawhip-ish", ""]) {
    assert.equal(parseCssColor(none), null, none);
  }
});

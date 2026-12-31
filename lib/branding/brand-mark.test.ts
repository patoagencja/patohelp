import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";

import { MARK_MAX_AREA, MARK_MAX_SIDE, crc32, encodeMaskPng, markWeight, maskInk, silhouetteMask, svgMarkSource } from "./brand-mark.ts";
import { decodePng, type RgbaImage } from "./logo-look.ts";

const inflate = (data: Uint8Array, max: number) => new Uint8Array(inflateSync(data, { maxOutputLength: Math.max(64, max) }));
const deflate = (data: Uint8Array) => new Uint8Array(deflateSync(data));

function image(w: number, h: number, px: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(px(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
}

/** Coverage of the mask inside / outside a box (in mask coordinates). */
const at = (m: { width: number; alpha: Uint8Array }, x: number, y: number) => m.alpha[y * m.width + x];

test("a wordmark on transparency: its painted pixels, cropped to the ink", () => {
  // Ink from x 20..179, y 30..49 inside a 200 x 80 canvas.
  const img = image(200, 80, (x, y) => (x >= 20 && x < 180 && y >= 30 && y < 50 && x % 10 < 7 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  const m = silhouetteMask(img)!;
  assert.ok(m.width <= MARK_MAX_SIDE && m.height < 40, `${m.width}x${m.height}`);
  assert.ok(m.width / m.height > 4, "keeps the wordmark's proportions");
  assert.ok(Math.max(...m.alpha) === 255);
});

test("an app icon: the glyph, not the plate it stands on", () => {
  // 192 x 192, transparent corners, an orange rounded plate, a white bar glyph.
  const img = image(192, 192, (x, y) => {
    const inPlate = (Math.abs(x - 95.5) < 80 && Math.abs(y - 95.5) < 96) || (Math.abs(x - 95.5) < 96 && Math.abs(y - 95.5) < 80);
    if (!inPlate) return [0, 0, 0, 0];
    const glyph = x >= 60 && x < 132 && y >= 60 && y < 132 && !(x >= 80 && x < 112 && y >= 80 && y < 112);
    return glyph ? [255, 255, 255, 255] : [243, 122, 32, 255];
  });
  const m = silhouetteMask(img)!;
  // Cropped to the 72 px glyph (+ air), the plate gone, the counter open.
  assert.ok(m.width < 90 && m.height < 90, `${m.width}x${m.height}`);
  const cx = Math.floor(m.width / 2);
  const cy = Math.floor(m.height / 2);
  assert.equal(at(m, cx, cy), 0, "the glyph's counter stays open");
  assert.equal(at(m, 0, 0), 0, "plate pixels are not part of the mark");
  assert.ok(at(m, Math.floor(m.width * 0.12), cy) > 200, "the glyph's stroke is solid");
});

test("an opaque box: the shape that differs from the box colour", () => {
  const img = image(120, 120, (x, y) => (Math.hypot(x - 60, y - 60) < 30 ? [20, 20, 20, 255] : [255, 255, 255, 255]));
  const m = silhouetteMask(img)!;
  assert.ok(m.width < 70, `${m.width}`);
  assert.ok(at(m, Math.floor(m.width / 2), Math.floor(m.height / 2)) > 200);
});

test("a solid one-colour mark on transparency is the mark, not a plate", () => {
  const img = image(100, 100, (x, y) => (Math.hypot(x - 50, y - 50) < 45 ? [10, 10, 10, 255] : [0, 0, 0, 0]));
  const m = silhouetteMask(img)!;
  assert.ok(at(m, Math.floor(m.width / 2), Math.floor(m.height / 2)) > 200);
});

test("no clear shape: a photo or a glyph in the plate's own colour", () => {
  const photo = image(64, 64, (x, y) => [(x * 37) & 255, (y * 59) & 255, (x * y) & 255, 255]);
  assert.equal(silhouetteMask(photo), null);
  const blank = image(64, 64, () => [243, 122, 32, 255]);
  assert.equal(silhouetteMask(blank), null);
});

test("big marks are scaled down to the page's pixel budget", () => {
  const img = image(800, 800, (x, y) => (Math.hypot(x - 400, y - 400) < 300 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  const m = silhouetteMask(img)!;
  assert.ok(m.width * m.height <= MARK_MAX_AREA * 1.02, `${m.width}x${m.height}`);
  // A long wordmark keeps more width than a square budget would give it.
  const long = image(1200, 150, (x, y) => (y >= 50 && y < 100 && x % 12 < 8 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  const w = silhouetteMask(long)!;
  assert.ok(w.width > 160 && w.width <= MARK_MAX_SIDE, `${w.width}x${w.height}`);
});

test("the mask PNG is valid and round-trips", () => {
  assert.equal(crc32(new TextEncoder().encode("IEND")), 0xae426082);
  const mask = { width: 3, height: 2, alpha: new Uint8Array([0, 128, 255, 255, 64, 0]) };
  const png = encodeMaskPng(mask, deflate);
  const back = decodePng(png, inflate)!;
  assert.equal(back.width, 3);
  assert.equal(back.height, 2);
  assert.deepEqual(Array.from({ length: 6 }, (_, i) => back.data[i * 4 + 3]), [0, 128, 255, 255, 64, 0]);
  assert.deepEqual(Array.from(back.data.subarray(0, 3)), [0, 0, 0]);
});

test("SVG marks are used as they are, unless drawn on a full background or too big", () => {
  const ok = svgMarkSource('<svg viewBox="0 0 120 30"><text>ORVELLO</text></svg>')!;
  assert.equal(ok.width, 120);
  assert.equal(ok.height, 30);
  assert.equal(svgMarkSource('<svg viewBox="0 0 48 48"><rect width="48" height="48" fill="#f37a20"/><path d="M1 1"/></svg>'), null);
  assert.equal(svgMarkSource('<svg viewBox="0 0 48 48"><rect width="100%" height="100%"/></svg>'), null);
  assert.ok(svgMarkSource('<svg viewBox="0 0 48 48"><rect x="10" y="10" width="20" height="20"/></svg>'));
  assert.equal(svgMarkSource(`<svg viewBox="0 0 1 1">${" ".repeat(60_000)}</svg>`), null);
  assert.equal(svgMarkSource("<html></html>"), null);
});

test("ink: how much of its box a mark covers", () => {
  assert.equal(maskInk({ width: 2, height: 2, alpha: new Uint8Array([255, 255, 0, 0]) }), 0.5);
  assert.equal(maskInk({ width: 1, height: 1, alpha: new Uint8Array([255]) }), 1);
  assert.equal(maskInk({ width: 0, height: 0, alpha: new Uint8Array(0) }), 0);
});

test("dense marks are painted fainter than airy ones, within bounds", () => {
  // A solid monogram (two thirds of its box) is the reference.
  assert.equal(markWeight(0.65), 1);
  assert.ok(markWeight(0.9) < 1 && markWeight(0.9) >= 0.8);
  assert.ok(markWeight(0.4) > 1);
  assert.equal(markWeight(0.05), 1.4, "a hairline mark is capped");
  assert.equal(markWeight(1), 0.81);
  assert.equal(markWeight(null), 1, "unknown (SVG) marks use the reference");
  assert.equal(markWeight(0), 1);
});

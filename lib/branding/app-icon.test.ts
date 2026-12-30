import assert from "node:assert/strict";
import { test } from "node:test";

import { appIconFrom, appIconProblem, iconSizes, parseAppIcon, sniffImage } from "./app-icon.ts";

const bytes = (...parts: Array<number[] | string>) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? Array.from(p, (c) => c.charCodeAt(0)) : p)));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];

const png = (w: number, h: number) =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(w), be32(h), [8, 6, 0, 0, 0]);
const svg = (s: string) => new TextEncoder().encode(s);

test("PNG, GIF, JPEG and ICO sizes", () => {
  assert.deepEqual(sniffImage(png(512, 512)), { kind: "png", width: 512, height: 512 });
  assert.deepEqual(sniffImage(png(600, 160)), { kind: "png", width: 600, height: 160 });
  assert.deepEqual(sniffImage(bytes("GIF89a", le16(48), le16(32))), { kind: "gif", width: 48, height: 32 });
  // SOI, an APP0 segment to skip, then SOF0 with height 300 and width 400.
  const jpeg = bytes([0xff, 0xd8], [0xff, 0xe0, 0x00, 0x10], new Array(14).fill(0), [0xff, 0xc0, 0x00, 0x11, 0x08], [0x01, 0x2c], [0x01, 0x90], [3]);
  assert.deepEqual(sniffImage(jpeg), { kind: "jpeg", width: 400, height: 300 });
  // Two entries: 16x16 and 256x256 (stored as 0).
  const ico = bytes([0, 0, 1, 0], le16(2), [16, 16, 0, 0, 1, 0, 32, 0], new Array(8).fill(0), [0, 0, 0, 0, 1, 0, 32, 0], new Array(8).fill(0));
  assert.deepEqual(sniffImage(ico), { kind: "ico", width: 256, height: 256 });
});

test("WebP in all three flavours", () => {
  const head = (chunk: string) => bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, [0, 0, 0, 0]);
  const vp8x = new Uint8Array([...head("VP8X"), 0, 0, 0, 0, ...le24(191), ...le24(191)]);
  assert.deepEqual(sniffImage(vp8x), { kind: "webp", width: 192, height: 192 });
  const vp8 = new Uint8Array([...head("VP8 "), 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(512), ...le16(256)]);
  assert.deepEqual(sniffImage(vp8), { kind: "webp", width: 512, height: 256 });
  const vp8l = new Uint8Array([...head("VP8L"), 0x2f, 0xff, 0xc1, 0x7f, 0x00]);
  assert.deepEqual(sniffImage(vp8l), { kind: "webp", width: 512, height: 512 });
});

test("SVG reads its viewBox, then width/height, past a declaration and comments", () => {
  assert.deepEqual(
    sniffImage(svg('\uFEFF<?xml version="1.0"?>\n<!-- logo --><!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect/></svg>')),
    { kind: "svg", width: 64, height: 64 }
  );
  assert.deepEqual(sniffImage(svg('<svg width="170px" height="48" xmlns="http://www.w3.org/2000/svg"></svg>')), {
    kind: "svg",
    width: 170,
    height: 48,
  });
  assert.deepEqual(sniffImage(svg('<svg width="100%" height="100%"></svg>')), { kind: "svg", width: null, height: null });
  // A soft-404 page is not an image.
  assert.equal(sniffImage(svg("<!doctype html><html><body><svg viewBox='0 0 1 1'></svg></body></html>")), null);
  assert.equal(sniffImage(svg("plain text")), null);
  assert.equal(sniffImage(new Uint8Array()), null);
});

test("only a square PNG / WebP of 144+ px or a square SVG can be the app icon", () => {
  assert.equal(appIconProblem({ kind: "png", width: 512, height: 512 }), null);
  assert.equal(appIconProblem({ kind: "webp", width: 192, height: 192 }), null);
  assert.equal(appIconProblem({ kind: "svg", width: 64, height: 64 }), null);
  assert.match(appIconProblem({ kind: "png", width: 600, height: 160 })!, /kwadratowa \(ta ma 600×160 px\)/);
  assert.match(appIconProblem({ kind: "png", width: 32, height: 32 })!, /co najmniej 144×144/);
  assert.match(appIconProblem({ kind: "jpeg", width: 512, height: 512 })!, /JPG/);
  assert.match(appIconProblem({ kind: "ico", width: 256, height: 256 })!, /ICO/);
  assert.match(appIconProblem({ kind: "svg", width: 170, height: 48 })!, /kwadratowa/);
  assert.match(appIconProblem({ kind: "svg", width: null, height: null })!, /viewBox/);
  assert.match(appIconProblem(null)!, /Nie udało się odczytać/);
});

test("appIconFrom keeps https only and records the size", () => {
  assert.deepEqual(appIconFrom("https://cdn.example.pl/icon.png", { kind: "png", width: 512, height: 512 }, "icon"), {
    url: "https://cdn.example.pl/icon.png",
    type: "image/png",
    size: 512,
    from: "icon",
  });
  assert.deepEqual(appIconFrom("https://example.pl/mark.svg", { kind: "svg", width: 40, height: 40 }, "logo"), {
    url: "https://example.pl/mark.svg",
    type: "image/svg+xml",
    size: null,
    from: "logo",
  });
  assert.equal(appIconFrom("http://example.pl/icon.png", { kind: "png", width: 512, height: 512 }, "icon"), null);
  assert.equal(appIconFrom("javascript:alert(1)", { kind: "png", width: 512, height: 512 }, "icon"), null);
  assert.equal(appIconFrom("https://example.pl/wide.png", { kind: "png", width: 600, height: 160 }, "logo"), null);
});

test("parseAppIcon re-checks what the database holds", () => {
  const ok = { url: "https://example.pl/icon.png", type: "image/png", size: 180, from: "icon" };
  assert.deepEqual(parseAppIcon(ok), ok);
  assert.deepEqual(parseAppIcon({ ...ok, type: "image/svg+xml", size: 512 }), { ...ok, type: "image/svg+xml", size: null });
  for (const bad of [
    null,
    "https://example.pl/icon.png",
    [],
    { ...ok, url: "http://example.pl/icon.png" },
    { ...ok, url: "data:image/png;base64,AAAA" },
    { ...ok, type: "image/jpeg" },
    { ...ok, size: null },
    { ...ok, size: 32 },
    { ...ok, from: "elsewhere" },
  ]) {
    assert.equal(parseAppIcon(bad), null, JSON.stringify(bad));
  }
  assert.equal(iconSizes({ url: "https://x.pl/a.png", type: "image/png", size: 192, from: "icon" }), "192x192");
  assert.equal(iconSizes({ url: "https://x.pl/a.svg", type: "image/svg+xml", size: null, from: "icon" }), "any");
});

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DARK_SURFACE,
  LIGHT_SURFACE,
  ON_FILL_DARK,
  ON_FILL_LIGHT,
  brandCssVariables,
  brandPalette,
  contrastHex,
  hslTriplet,
  parseHex,
  toHex,
} from "./palette.ts";

// A spread of real-world brand colours: deep, mid, light, greys and the
// awkward ones (yellow, white, black, a mid-tone where neither white nor
// black text reaches 4.5:1 without moving the fill).
const SAMPLES = [
  "#0e7490", // the demo's Mediaspec teal
  "#e30613", // signal red
  "#ff6600", // orange
  "#ffd400", // yellow
  "#1e3a8a", // navy
  "#000000",
  "#ffffff",
  "#808080",
  "#7a7a7a", // neither white nor ink reaches 4.5:1 as is
  "#22c55e",
  "#a855f7",
  "#00ffff",
];

test("parseHex accepts only #rrggbb and round-trips through toHex", () => {
  assert.deepEqual(parseHex("#0E7490"), { r: 14, g: 116, b: 144 });
  assert.equal(toHex(parseHex("#0E7490")!), "#0e7490");
  for (const bad of ["0e7490", "#0e749", "#0e74900", "#xyzxyz", "red", "", "#fff"]) {
    assert.equal(parseHex(bad), null, bad);
  }
});

test("known contrast ratios", () => {
  assert.equal(Math.round(contrastHex("#000000", "#ffffff") * 10) / 10, 21);
  assert.equal(contrastHex("#123456", "#123456"), 1);
  assert.equal(contrastHex("nope", "#ffffff"), 0);
});

test("every sample gets readable text on its fill and visible lines, in both themes", () => {
  for (const hex of SAMPLES) {
    const p = brandPalette(hex)!;
    assert.ok(p, hex);
    for (const [theme, tone, surface] of [
      ["light", p.light, LIGHT_SURFACE],
      ["dark", p.dark, DARK_SURFACE],
    ] as const) {
      assert.ok(contrastHex(tone.fill, tone.onFill) >= 4.5, `${hex} ${theme}: text on fill`);
      assert.ok([ON_FILL_LIGHT, ON_FILL_DARK].includes(tone.onFill), `${hex} ${theme}: text is white or ink`);
      assert.ok(contrastHex(tone.line, surface) >= (theme === "dark" ? 4.5 : 3), `${hex} ${theme}: line on surface`);
      assert.ok(contrastHex(tone.text, surface) >= 4.5, `${hex} ${theme}: text on surface`);
      // Also against pure white glass in light mode (it is lighter than the canvas).
      if (theme === "light") assert.ok(contrastHex(tone.line, "#ffffff") >= 3, `${hex}: line on white`);
    }
    // The light pill stands out from the canvas; the dark one from the dark glass.
    assert.ok(contrastHex(p.light.fill, LIGHT_SURFACE) >= 1.5, `${hex}: light fill visible`);
    assert.ok(contrastHex(p.dark.fill, DARK_SURFACE) >= 3, `${hex}: dark fill visible`);
  }
});

test("a colour that already works is used as it is", () => {
  const p = brandPalette("#0E7490")!;
  assert.equal(p.base, "#0e7490");
  assert.equal(p.light.fill, "#0e7490");
  assert.equal(p.light.onFill, "#ffffff");
  assert.equal(p.light.line, "#0e7490");
  const red = brandPalette("#e30613")!;
  assert.equal(red.light.fill, "#e30613");
  assert.equal(red.light.onFill, "#ffffff");
});

test("light brands get dark text, dark brands get lightened for the dark theme", () => {
  const yellow = brandPalette("#ffd400")!;
  assert.equal(yellow.light.onFill, ON_FILL_DARK);
  // The yellow line is darkened for the light canvas, kept for the dark one.
  assert.notEqual(yellow.light.line, "#ffd400");
  assert.equal(yellow.dark.line, "#ffd400");

  const navy = brandPalette("#1e3a8a")!;
  assert.equal(navy.light.fill, "#1e3a8a");
  assert.notEqual(navy.dark.fill, "#1e3a8a");
  assert.ok(contrastHex(navy.dark.line, DARK_SURFACE) >= 3);
});

test("black, white and grey brands get Kaleido's ink / paper pill, not a disabled-looking grey", () => {
  const black = brandPalette("#000000")!;
  assert.equal(black.light.fill, "#000000");
  assert.equal(black.dark.onFill, ON_FILL_DARK);
  assert.ok(contrastHex(black.dark.fill, DARK_SURFACE) >= 10);
  const white = brandPalette("#ffffff")!;
  assert.equal(white.dark.fill, "#ffffff");
  assert.equal(white.light.onFill, ON_FILL_LIGHT);
  assert.ok(contrastHex(white.light.fill, LIGHT_SURFACE) >= 10);
});

test("the hue survives the adjustments", () => {
  const navy = brandPalette("#1e3a8a")!;
  const hue = (hex: string) => Number(hslTriplet(hex)!.split(" ")[0]);
  assert.ok(Math.abs(hue(navy.dark.fill) - hue("#1e3a8a")) < 3);
  assert.ok(Math.abs(hue(navy.dark.line) - hue("#1e3a8a")) < 3);
});

test("no palette and no CSS variables for anything but a strict hex", () => {
  for (const bad of [null, undefined, "", "red", "#12345", "url(x)", "#0e7490;color:red"]) {
    assert.equal(brandPalette(bad), null);
    assert.equal(brandCssVariables(bad), null);
  }
});

test("CSS variables are plain triplets built from numbers", () => {
  const vars = brandCssVariables("#0E7490")!;
  assert.equal(vars["--client-accent"], "#0e7490");
  for (const [key, value] of Object.entries(vars)) {
    if (key === "--client-accent") continue;
    assert.match(value, /^\d{1,3}(\.\d)? \d{1,3}(\.\d)?% \d{1,3}(\.\d)?%$/, key);
  }
  assert.equal(hslTriplet("#ffffff"), "0 0% 100%");
  assert.equal(hslTriplet("#000000"), "0 0% 0%");
});

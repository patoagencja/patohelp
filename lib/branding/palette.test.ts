import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  DARK_SURFACE,
  LIGHT_SURFACE,
  ON_FILL_DARK,
  ON_FILL_LIGHT,
  SKY_TINT_MAX,
  THEME_TOKENS,
  brandCssVariables,
  brandEmailTone,
  brandPalette,
  brandTheme,
  composite,
  contrast,
  contrastHex,
  hslTriplet,
  luminance,
  parseHex,
  parseTriplet,
  toHex,
  type Rgb,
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

test("CSS variables are triplets built from numbers, every theme token for both themes", () => {
  const vars = brandCssVariables("#0E7490")!;
  assert.equal(vars["--client-accent"], "#0e7490");
  for (const [key, value] of Object.entries(vars)) {
    if (key === "--client-accent") continue;
    assert.match(value, /^\d{1,3}(\.\d)? \d{1,3}(\.\d)?% \d{1,3}(\.\d)?%( \/ (0|1|0?\.\d{1,3}))?$/, key);
  }
  for (const token of THEME_TOKENS) {
    assert.ok(vars[`--bl-${token}`], `light ${token}`);
    assert.ok(vars[`--bd-${token}`], `dark ${token}`);
  }
  assert.equal(Object.keys(vars).length, 1 + THEME_TOKENS.length * 2);
  assert.equal(hslTriplet("#ffffff"), "0 0% 100%");
  assert.equal(hslTriplet("#000000"), "0 0% 0%");
});

// ---------------------------------------------------------------------------
// The brand theme

const rgbOf = (value: string) => parseTriplet(value)!.rgb;
const ratio = (a: Rgb, b: Rgb) => contrast(a, b);
/** A token with alpha as it lands on `bg`. */
const landed = (value: string, bg: Rgb) => {
  const p = parseTriplet(value)!;
  return composite(p.rgb, p.alpha, bg);
};

test("brand theme: text, lines and pills reach their contrast on the surfaces they land on", () => {
  for (const hex of [...SAMPLES, "#f37a20", "#411f0f", "#fdf7ef"]) {
    const theme = brandTheme(hex)!;
    for (const mode of ["light", "dark"] as const) {
      const t = theme[mode];
      const at = `${hex} ${mode}`;
      const bg = rgbOf(t.background);
      const card = rgbOf(t.card);
      const muted = rgbOf(t.muted);
      const glass = landed(t.g1, bg);
      const surfaces = [bg, card, muted, glass];
      const fg = rgbOf(t.foreground);
      for (const s of surfaces) {
        assert.ok(ratio(fg, s) >= 12, `${at}: ink`);
        assert.ok(ratio(landed(t["ink-3"], s), s) >= 4.5, `${at}: quiet ink`);
        assert.ok(ratio(rgbOf(t["muted-foreground"]), s) >= 4.5, `${at}: muted text`);
        assert.ok(ratio(rgbOf(t.primary), s) >= 4.5, `${at}: links`);
        assert.ok(ratio(rgbOf(t.ring), s) >= (mode === "light" ? 3 : 4.5), `${at}: focus ring`);
        assert.ok(ratio(rgbOf(t["lime-line"]), s) >= (mode === "light" ? 3 : 4.5), `${at}: chart line`);
        for (const series of ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6"] as const) {
          assert.ok(ratio(rgbOf(t[series]), s) >= 2.6, `${at}: ${series}`);
        }
      }
      assert.ok(ratio(rgbOf(t["primary-foreground"]), rgbOf(t.primary)) >= 4.5, `${at}: text on a link-coloured button`);
      assert.ok(ratio(rgbOf(t["accent-foreground"]), rgbOf(t.accent)) >= 4.5, `${at}: accent chip`);
      assert.ok(ratio(rgbOf(t["anchor-foreground"]), rgbOf(t.anchor)) >= 7, `${at}: selected pill`);
      assert.ok(ratio(rgbOf(t["anchor-dot"]), rgbOf(t.anchor)) >= 3, `${at}: dot on the selected pill`);
      assert.ok(ratio(rgbOf(t["lime-foreground"]), rgbOf(t.lime)) >= 4.5, `${at}: text on the signature fill`);
      assert.ok(ratio(rgbOf(t["tooltip-foreground"]), rgbOf(t.tooltip)) >= 7, `${at}: toast`);
      // The selected pill and the signature fill stand out from the page.
      assert.ok(ratio(rgbOf(t.anchor), bg) >= 7, `${at}: pill on the page`);
      assert.ok(ratio(rgbOf(t.border), bg) >= 1.1, `${at}: borders show`);
    }
  }
});

test("an orange brand gives warm cream paper in light and a warm near-black in dark", () => {
  const theme = brandTheme("#F37A20")!;
  const paper = rgbOf(theme.light.background);
  const cream = parseHex("#fdf7ef")!;
  for (const ch of ["r", "g", "b"] as const) assert.ok(Math.abs(paper[ch] - cream[ch]) <= 6, `paper ${ch}`);
  const night = rgbOf(theme.dark.background);
  assert.ok(night.r > night.b + 3, "dark canvas leans warm");
  assert.ok(luminance(night) < 0.015, "dark canvas is near-black");
  // Ink stays near-black / near-white.
  assert.ok(luminance(rgbOf(theme.light.foreground)) < 0.015);
  assert.ok(luminance(rgbOf(theme.dark.foreground)) > 0.85);
  // The selected pill is a deep brand-hued ink with the brand as its dot.
  assert.equal(toHex(rgbOf(theme.light["anchor-dot"])), "#f37a20");
  const pillHue = Number(theme.light.anchor.split(" ")[0]);
  assert.ok(Math.abs(pillHue - 26) < 4, "pill keeps the hue");
});

test("the sky's brand tint stays faint and a grey brand gets neutral surfaces", () => {
  for (const hex of SAMPLES) {
    const theme = brandTheme(hex)!;
    for (const mode of ["light", "dark"] as const) {
      for (const blob of ["blob1", "blob2", "blob3"] as const) {
        assert.ok(parseTriplet(theme[mode][blob])!.alpha <= SKY_TINT_MAX, `${hex} ${mode} ${blob}`);
      }
    }
  }
  const grey = brandTheme("#808080")!;
  for (const token of ["background", "card", "muted", "border", "foreground"] as const) {
    assert.match(grey.light[token], /^\d+(\.\d)? 0% /, token);
    assert.match(grey.dark[token], /^\d+(\.\d)? 0% /, token);
  }
});

test("globals.css maps every theme token for the light and the dark theme", () => {
  const css = readFileSync("app/globals.css", "utf8");
  for (const token of THEME_TOKENS) {
    assert.ok(css.includes(`var(--bl-${token})`), `light ${token}`);
    assert.ok(css.includes(`var(--bd-${token})`), `dark ${token}`);
  }
});

test("the e-mail tone: a readable button, links on white and a calm deep hero band", () => {
  for (const hex of SAMPLES) {
    const t = brandEmailTone(hex)!;
    assert.ok(contrastHex(t.fill, t.onFill) >= 4.5, `${hex}: button`);
    assert.ok(contrastHex(t.text, "#ffffff") >= 4.5, `${hex}: link on white`);
    assert.ok(contrastHex(t.deep, t.onDeep) >= 7, `${hex}: hero text`);
    // The hero is a deep ink, not the saturated brand.
    assert.ok(luminance(parseHex(t.deep)!) < 0.03, `${hex}: hero is deep`);
  }
  assert.equal(brandEmailTone(null), null);
  assert.equal(brandEmailTone("#12345"), null);
});

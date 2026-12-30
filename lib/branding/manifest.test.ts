import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CLIENT_MANIFEST_PATH,
  KALEIDO_CANVAS,
  KALEIDO_MANIFEST_ICONS,
  appName,
  clientManifest,
  clientManifestPath,
  manifestIcons,
} from "./manifest.ts";

const icon = { url: "https://cdn.sunew.example/icon-512.png", type: "image/png" as const, size: 512, from: "icon" as const };

test("a shop opens on Dziś, everyone else on the overview, inside its own scope", () => {
  const shop = clientManifest({ name: "Sunew", base: "/sunew", shop: true, icon, brandColor: "#E30613" });
  assert.equal(shop.name, "Sunew");
  assert.equal(shop.short_name, "Sunew");
  assert.equal(shop.start_url, "/sunew/dzis");
  assert.equal(shop.scope, "/sunew");
  assert.equal(shop.id, "/sunew");
  assert.equal(shop.theme_color, "#e30613");
  assert.equal(shop.background_color, KALEIDO_CANVAS);
  assert.equal(shop.display, "standalone");
  assert.deepEqual(shop.icons, [{ src: icon.url, sizes: "512x512", type: "image/png", purpose: "any" }]);

  const dre = clientManifest({ name: "DRE", base: "/dre/", shop: false, icon: null, brandColor: null });
  assert.equal(dre.start_url, "/dre");
  assert.equal(dre.scope, "/dre");
  assert.equal(dre.theme_color, KALEIDO_CANVAS);
  assert.deepEqual(dre.icons, KALEIDO_MANIFEST_ICONS);
  assert.doesNotMatch(dre.description, /sklep/);
});

test("the manifest carries brand facts only", () => {
  const m = clientManifest({ name: "Sunew", base: "/sunew", shop: true, icon, brandColor: "#e30613" });
  assert.deepEqual(Object.keys(m).sort(), [
    "background_color",
    "description",
    "display",
    "icons",
    "id",
    "lang",
    "name",
    "orientation",
    "scope",
    "short_name",
    "start_url",
    "theme_color",
  ]);
});

test("an SVG icon scales; a bad colour falls back to the canvas", () => {
  assert.deepEqual(manifestIcons({ ...icon, url: "https://x.pl/mark.svg", type: "image/svg+xml", size: null }), [
    { src: "https://x.pl/mark.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
  ]);
  const m = clientManifest({ name: "X", base: "/x", shop: false, icon: null, brandColor: "red;}" });
  assert.equal(m.theme_color, KALEIDO_CANVAS);
});

test("app names are one tidy line", () => {
  assert.equal(appName("  Okna \n Łódź  "), "Okna Łódź");
  assert.equal(appName("   "), "Kaleido");
  assert.equal(appName("x".repeat(100)).length, 60);
});

test("only /<slug>/manifest.webmanifest is let through", () => {
  for (const ok of ["/sunew/manifest.webmanifest", "/dre/manifest.webmanifest", "/https-www-olx-pl/manifest.webmanifest", "/demo-full/manifest.webmanifest"]) {
    assert.ok(CLIENT_MANIFEST_PATH.test(ok), ok);
  }
  for (const bad of [
    "/manifest.webmanifest",
    "/sunew",
    "/sunew/",
    "/sunew/manifest.webmanifest/x",
    "/sunew/settings/manifest.webmanifest",
    "/sunew/manifest.json",
    "/Sunew/manifest.webmanifest",
    "/-x/manifest.webmanifest",
    "/sunew/manifest.webmanifestx",
    "//evil.example/manifest.webmanifest",
    `/${"a".repeat(49)}/manifest.webmanifest`,
  ]) {
    assert.ok(!CLIENT_MANIFEST_PATH.test(bad), bad);
  }
  assert.ok(CLIENT_MANIFEST_PATH.test(clientManifestPath("sunew")));
});

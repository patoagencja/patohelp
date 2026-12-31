import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hasTagLoader, scanHtml } from "./detect.ts";

// Fixtures: fictional shops and IDs only (the repo is public).
const page = (head: string, body = "<main><h1>Sklep Przykładowy</h1><p>" + "Opis oferty. ".repeat(30) + "</p></main>") =>
  `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Przykład</title>${head}</head><body>${body}</body></html>`;

const GTAG_V2 = `
<script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST123456"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('consent', 'default', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  gtag('js', new Date());
  gtag('config', 'G-TEST123456');
  gtag('config', 'AW-123456789');
</script>`;

const PIXEL = `
<script>
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){};t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '100000000000001');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=100000000000001&amp;ev=PageView&amp;noscript=1"/></noscript>`;

const GTM = `
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});
var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;
j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-TEST12');</script>`;

describe("scanHtml", () => {
  test("gtag.js with Consent Mode v2 and a Meta pixel", () => {
    const s = scanHtml(page(GTAG_V2 + PIXEL));
    assert.deepEqual(s.ga4Ids, ["G-TEST123456"]);
    assert.deepEqual(s.adsIds, ["AW-123456789"]);
    assert.equal(s.gtagJs, true);
    assert.equal(s.metaPixel, true);
    assert.deepEqual(s.metaPixelIds, ["100000000000001"]);
    assert.equal(s.consentDefault, true);
    assert.equal(s.consentV2, true);
    assert.deepEqual(s.gtmIds, []);
    assert.equal(s.firstPartyTagging, false);
    assert.equal(s.botWall, false);
    assert.equal(s.clientRendered, false);
    assert.equal(hasTagLoader(s), false);
  });

  test("Consent Mode without the v2 parameters", () => {
    const s = scanHtml(page(`<script>gtag("consent","default",{"ad_storage":"denied","analytics_storage":"denied"});gtag("config","G-TEST123456");</script>`));
    assert.equal(s.consentDefault, true);
    assert.equal(s.consentV2, false);
  });

  test("a GTM container and a cookie banner, no tag in the HTML", () => {
    const s = scanHtml(
      page(
        `<script id="Cookiebot" src="https://consent.cookiebot.com/uc.js" data-cbid="00000000-0000-0000-0000-000000000000" type="text/javascript"></script>` +
          GTM,
        `<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-TEST12" height="0" width="0"></iframe></noscript><main>${"Tekst strony. ".repeat(40)}</main>`
      )
    );
    assert.deepEqual(s.gtmIds, ["GTM-TEST12"]);
    assert.deepEqual(s.ga4Ids, []);
    assert.equal(s.metaPixel, false);
    assert.deepEqual(s.cmps, ["Cookiebot"]);
    assert.equal(s.consentDefault, false);
    assert.equal(hasTagLoader(s), true);
  });

  test("common banners by their script host", () => {
    const cases: Array<[string, string]> = [
      [`<script src="https://cdn-cookieyes.com/client_data/abc/script.js"></script>`, "CookieYes"],
      [`<script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>`, "OneTrust"],
      [`<script src="https://cdn.iubenda.com/cs/iubenda_cs.js"></script>`, "iubenda"],
      [`<script src="https://app.usercentrics.eu/browser-ui/latest/loader.js"></script>`, "Usercentrics"],
    ];
    for (const [head, name] of cases) assert.deepEqual(scanHtml(page(head)).cmps, [name], name);
  });

  test("tags parked until consent (type=text/plain)", () => {
    const s = scanHtml(
      page(
        `<script type="text/plain" data-cookieconsent="statistics" src="https://www.googletagmanager.com/gtag/js?id=G-TEST123456"></script>` +
          `<script type="text/plain" data-cookieconsent="marketing">fbq('init','100000000000002');</script>`
      )
    );
    assert.equal(s.blockedUntilConsent.google, true);
    assert.equal(s.blockedUntilConsent.meta, true);
    // Parked is still present: the tag exists, it just waits.
    assert.deepEqual(s.ga4Ids, ["G-TEST123456"]);
    assert.deepEqual(s.metaPixelIds, ["100000000000002"]);
  });

  test("commented-out snippets, JSON-LD and visible copy don't count", () => {
    const s = scanHtml(
      page(
        `<!-- <script>fbq('init','100000000000009');gtag('config','G-OLD0000000');</script> -->` +
          `<script type="application/ld+json">{"@type":"Product","name":"Zegarek G-SHOCKPRO1","sku":"GTM-ABC1234"}</script>`,
        `<main><p>W artykule: wpisz GTM-XYZ9876 i G-DEMO000000 w panelu.</p>${"Treść. ".repeat(40)}</main>`
      )
    );
    assert.deepEqual(s.ga4Ids, []);
    assert.deepEqual(s.gtmIds, []);
    assert.equal(s.metaPixel, false);
  });

  test("only a Universal Analytics snippet", () => {
    const s = scanHtml(page(`<script>(function(i,s,o,g,r,a,m){})(window,document,'script','https://www.google-analytics.com/analytics.js','ga');ga('create', 'UA-1234567-1', 'auto');</script>`));
    assert.deepEqual(s.uaIds, ["UA-1234567-1"]);
    assert.deepEqual(s.ga4Ids, []);
  });

  test("two GA4 properties and two pixels", () => {
    const s = scanHtml(
      page(
        `<script>gtag('config','G-AAAA111111');gtag('config','G-BBBB222222');fbq('init','100000000000003');fbq('init','100000000000004');</script>`
      )
    );
    assert.deepEqual(s.ga4Ids, ["G-AAAA111111", "G-BBBB222222"]);
    assert.deepEqual(s.metaPixelIds, ["100000000000003", "100000000000004"]);
  });

  test("server-side tagging: GTM loaded from the shop's own subdomain", () => {
    const s = scanHtml(page(GTM.replace("https://www.googletagmanager.com/gtm.js", "https://sgtm.sklep-przyklad.pl/gtm.js")));
    assert.equal(s.firstPartyTagging, true);
    assert.equal(hasTagLoader(s), true);
  });

  test("Shopify with Web Pixels: platform and the sandbox loader", () => {
    const s = scanHtml(
      page(
        `<link rel="preconnect" href="https://cdn.shopify.com"><script id="web-pixels-manager-setup">(function e(){window.webPixelsManager=1})();</script>`
      )
    );
    assert.equal(s.platform, "Shopify");
    assert.equal(s.webPixels, true);
    assert.equal(hasTagLoader(s), true);
  });

  test("WooCommerce wins over plain WordPress", () => {
    const s = scanHtml(page(`<link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css">`));
    assert.equal(s.platform, "WooCommerce");
    assert.equal(scanHtml(page(`<link rel="stylesheet" href="/wp-content/themes/x/style.css">`)).platform, "WordPress");
  });

  test("a Cloudflare challenge page is a bot wall", () => {
    const s = scanHtml(
      `<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={cvId:'3'};</script></body></html>`
    );
    assert.equal(s.botWall, true);
    assert.equal(s.clientRendered, false);
    // The challenge script alone, under another title.
    assert.equal(scanHtml(`<html><head><title>Sprawdzanie</title></head><body><script>window._cf_chl_opt={};</script></body></html>`).botWall, true);
    // Cloudflare's script on an ordinary page is not a wall.
    assert.equal(scanHtml(page(`<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>`)).botWall, false);
  });

  test("an empty app shell reads as client-rendered", () => {
    const s = scanHtml(`<!doctype html><html><head><script type="module" src="/assets/index.js"></script></head><body><div id="root"></div></body></html>`);
    assert.equal(s.clientRendered, true);
  });

  test("pixel ID from the noscript image alone", () => {
    const s = scanHtml(page(`<noscript><img src="https://www.facebook.com/tr?id=100000000000005&amp;ev=PageView&amp;noscript=1"></noscript>`));
    assert.equal(s.metaPixel, true);
    assert.deepEqual(s.metaPixelIds, ["100000000000005"]);
  });
});

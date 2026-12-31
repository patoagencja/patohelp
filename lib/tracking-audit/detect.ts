// "Audyt mierzenia", part 1: what the client's homepage HTML says about its
// tracking - the Google tag / GA4, Google Tag Manager, the Meta pixel and
// Google Consent Mode, plus the cookie banner (CMP) and the shop platform.
// Pure and import-free (no "@/"): the unit tests run this file directly
// under Node's type stripping, on fixture strings.
//
// What HTML can and can't tell:
// - It sees what the server sends. Tags added later by GTM, a CMP or a
//   platform app (Shopify Web Pixels) never appear in it, so "not in the
//   HTML" is reported as "nie widać w kodzie strony", never as "missing" when
//   a loader that could inject it is present.
// - Meta's Conversions API runs server to server and is invisible here by
//   design; it is judged from the purchases Meta reports (assess.ts).
// - Commented-out snippets and JSON-LD product data are stripped first, so
//   an old `<!-- fbq('init', ...) -->` or a "G-SHOCK" product name is not
//   read as a live tag.

export interface TagScan {
  /** GA4 measurement IDs (G-…), distinct, in page order. */
  ga4Ids: string[];
  /** Google Ads conversion IDs (AW-…). */
  adsIds: string[];
  /** Google tag IDs (GT-…): a combined tag that may carry GA4 and Ads. */
  googleTagIds: string[];
  /** Universal Analytics IDs (UA-…): stopped collecting in July 2024. */
  uaIds: string[];
  /** gtag.js is loaded (Google's own script, or a first-party copy of it). */
  gtagJs: boolean;
  /** Google Tag Manager container IDs (GTM-…). */
  gtmIds: string[];
  /** GTM or gtag.js served from a non-Google host (server-side tagging). */
  firstPartyTagging: boolean;
  /** fbq / fbevents.js / the noscript pixel image. */
  metaPixel: boolean;
  /** Meta pixel IDs found in fbq('init') or the noscript image. */
  metaPixelIds: string[];
  /** gtag('consent', 'default', …) or its dataLayer form. */
  consentDefault: boolean;
  /** Consent Mode v2 parameters (ad_user_data / ad_personalization). */
  consentV2: boolean;
  /** Cookie banners (consent management platforms) by display name. */
  cmps: string[];
  /** Tags parked as type="text/plain" until the visitor consents. */
  blockedUntilConsent: { google: boolean; meta: boolean };
  /** Shop / site platform, when recognisable. */
  platform: string | null;
  /** Shopify Web Pixels: platform apps load tags in a sandbox, not in HTML. */
  webPixels: boolean;
  /** A bot challenge page (Cloudflare, DataDome…) came back instead of the site. */
  botWall: boolean;
  /** Nearly no server-rendered text: the page is built in the browser. */
  clientRendered: boolean;
}

const uniq = (xs: Iterable<string>): string[] => [...new Set(xs)];

function all(re: RegExp, text: string, group = 0): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(re)) if (m[group]) out.push(m[group]);
  return out;
}

// Banners by the script host or global they ship with. Names are what the
// client sees in their own admin panel.
const CMP_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ["Cookiebot", /consent\.cookiebot\.(?:com|eu)|\bCookiebot\b|CookieConsent\.renew/],
  ["CookieYes", /cdn-cookieyes\.com|\bcookieyes\b|cookie-law-info/i],
  ["OneTrust", /cdn\.cookielaw\.org|otSDKStub|\boptanon|\bonetrust\b/i],
  ["iubenda", /cdn\.iubenda\.com|\b_iub\b|\biubenda\b/i],
  ["Usercentrics", /usercentrics\.eu|\busercentrics\b/i],
  ["Didomi", /privacy-center\.org|\bdidomi\b/i],
  ["Complianz", /\bcomplianz\b|\bcmplz[-_]/i],
  ["Cookie-Script", /cookie-script\.com/i],
  ["Cookie Information", /cookieinformation\.com/i],
  ["consentmanager", /consentmanager\.net/i],
  ["Axeptio", /\baxeptio\b/i],
  ["CookieFirst", /cookiefirst\.com/i],
  ["CookieHub", /cookiehub\.(?:net|eu)/i],
  ["Borlabs Cookie", /\bborlabs[-_]cookie|\bBorlabsCookie\b/i],
  ["Real Cookie Banner", /real-cookie-banner/i],
  ["GDPR Cookie Compliance", /moove_gdpr|gdpr-cookie-compliance/i],
  ["Termly", /app\.termly\.io/i],
  ["Osano", /cmp\.osano\.com/i],
  ["Quantcast Choice", /quantcast\.mgr\.consensu\.org|cmp\.inmobi\.com|cmp\.quantcast\.com/i],
  ["TrustArc", /consent\.trustarc\.com|consent\.truste\.com/i],
  ["Klaro", /\bklaro(?:\.min)?\.js|\bklaroConfig\b/i],
];

const PLATFORM_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ["Shopify", /cdn\.shopify\.com|\bShopify\.theme\b|\.myshopify\.com/],
  ["WooCommerce", /\bwoocommerce\b/i],
  ["PrestaShop", /\bprestashop\b/i],
  ["Shoper", /\bshoper\.pl\b|<meta[^>]+content=["']Shoper/i],
  ["IdoSell", /\bidosell\b|\biai-shop\b/i],
  ["Magento", /\bMagento\b|\/static\/version\d+\/frontend\//],
  ["Wix", /static\.wixstatic\.com|\bwix-code\b|\bX-Wix-/i],
  ["WordPress", /\/wp-content\/|\/wp-includes\//],
];

/** HTML without comments and JSON-LD / template blocks (never live tags). */
function stripInert(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, " ");
}

interface ScriptBlock {
  attrs: string;
  body: string;
}

function scriptBlocks(html: string): ScriptBlock[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map((m) => ({ attrs: m[1], body: m[2] }));
}

/**
 * The text tags live in: every script (attributes + body), noscript blocks
 * (GTM iframe, pixel image) and src/href attributes (preloads, iframes).
 * Visible copy is left out so an article that mentions "GTM-ABC123" or a
 * product called "G-…" doesn't count.
 */
function tagText(html: string, scripts: readonly ScriptBlock[]): string {
  const parts: string[] = scripts.map((s) => `${s.attrs}\n${s.body}`);
  for (const m of html.matchAll(/<noscript\b[^>]*>([\s\S]*?)<\/noscript\s*>/gi)) parts.push(m[1]);
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) parts.push(m[1]);
  // Entities as they appear in attributes: "&amp;id=" -> "&id=".
  return parts.join("\n").replace(/&amp;/g, "&");
}

const GOOGLE_TAG_HOST = /(^|\.)googletagmanager\.com$|(^|\.)google-analytics\.com$/i;

/** Hosts gtm.js / gtag.js load from, when spelled as a full URL. */
function loaderHosts(text: string): string[] {
  return all(/https?:\/\/([a-z0-9.-]+)\/[^\s"'<>]*?(?:gtm\.js|gtag\/js)\?/gi, text, 1).map((h) => h.toLowerCase());
}

function isConsentParked(attrs: string): boolean {
  // Cookiebot, iubenda, Complianz and most others park a tag as text/plain
  // (plus a category attribute) and turn it on after consent.
  return /\btype\s*=\s*["']?text\/plain/i.test(attrs);
}

function visibleTextLength(html: string): number {
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return body
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim().length;
}

const BOT_WALL = [
  /<title>\s*Just a moment\.\.\.\s*<\/title>/i,
  /cf_chl_opt\b|\/cdn-cgi\/challenge-platform\/h\/[bg]\/orchestrate/,
  /<title>\s*Attention Required! \| Cloudflare\s*<\/title>/i,
  /captcha-delivery\.com|\bdatadome\b/i,
  /_Incapsula_Resource|Incapsula incident ID/i,
  /Sucuri WebSite Firewall/i,
];

/** Everything this module can read from one page's HTML. */
export function scanHtml(rawHtml: string): TagScan {
  const html = stripInert(rawHtml);
  const scripts = scriptBlocks(html);
  const text = tagText(html, scripts);

  const ga4Ids = uniq(all(/\bG-[A-Z0-9]{6,12}\b/g, text));
  const adsIds = uniq(all(/\bAW-\d{6,12}\b/g, text));
  const googleTagIds = uniq(all(/\bGT-[A-Z0-9]{6,12}\b/g, text));
  const uaIds = uniq(all(/\bUA-\d{4,10}-\d{1,4}\b/g, text));
  const gtmIds = uniq(all(/\bGTM-[A-Z0-9]{4,10}\b/g, text));
  const gtagJs = /gtag\/js\b/i.test(text) || /\bgtag\(\s*["']config["']/.test(text);
  const firstPartyTagging = loaderHosts(text).some((h) => !GOOGLE_TAG_HOST.test(h));

  const metaPixelIds = uniq([
    ...all(/\bfbq\(\s*["']init["']\s*,\s*["']?(\d{10,20})/g, text, 1),
    ...all(/facebook\.com\/tr\/?\?[^"'\s<>]*?\bid=(\d{10,20})/gi, text, 1),
    // PixelYourSite and similar plugins keep the IDs in a JSON config.
    ...all(/["']pixelIds["']\s*:\s*\[\s*["'](\d{10,20})["']/g, text, 1),
  ]);
  const metaPixel =
    metaPixelIds.length > 0 || /connect\.facebook\.net\/[a-zA-Z_]+\/fbevents\.js|\bfbq\(/.test(text);

  // gtag('consent','default',{…}) and dataLayer.push(['consent','default',…])
  // share the same token pair.
  const consentDefault = /["']consent["']\s*,\s*["']default["']/.test(text);
  const consentV2 = consentDefault && /\bad_user_data\b|\bad_personalization\b/.test(text);

  const cmps = CMP_PATTERNS.filter(([, re]) => re.test(html)).map(([name]) => name);
  // A WooCommerce shop matches WordPress too: the shop is listed first, so
  // plain "WordPress" only shows when no shop platform matched.
  const platform = PLATFORM_PATTERNS.find(([, re]) => re.test(html))?.[0] ?? null;
  const webPixels = /web-pixels-manager|webPixelsManager|web_pixels_manager/i.test(html);

  const parked = scripts.filter((s) => isConsentParked(s.attrs)).map((s) => `${s.attrs}\n${s.body}`);
  const blockedUntilConsent = {
    google: parked.some((s) => /googletagmanager\.com|\bgtag\(|\bG-[A-Z0-9]{6,12}\b|\bGTM-[A-Z0-9]{4,10}\b/.test(s)),
    meta: parked.some((s) => /fbevents\.js|\bfbq\(/.test(s)),
  };

  const botWall = BOT_WALL.some((re) => re.test(rawHtml));
  // An empty app mount (#root, #__next…) with little text around it: the
  // page is assembled by its JS bundle, which may add tags we can't see.
  const textLength = visibleTextLength(html);
  const emptyMount = /<div\b[^>]*\bid=["'](?:root|app|__next|__nuxt|svelte)["'][^>]*>\s*<\/div>/i.test(html);
  const clientRendered = !botWall && scripts.length > 0 && (textLength < 40 || (emptyMount && textLength < 300));

  return {
    ga4Ids,
    adsIds,
    googleTagIds,
    uaIds,
    gtagJs,
    gtmIds,
    firstPartyTagging,
    metaPixel,
    metaPixelIds,
    consentDefault,
    consentV2,
    cmps,
    blockedUntilConsent,
    platform,
    webPixels,
    botWall,
    clientRendered,
  };
}

/** Anything that can inject tags the HTML doesn't show. */
export function hasTagLoader(scan: TagScan): boolean {
  return scan.gtmIds.length > 0 || scan.webPixels || scan.firstPartyTagging;
}

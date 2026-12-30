// The client's app icon: what the browser tab, the iPhone home screen and
// the installed phone app ("Zainstaluj aplikację") show for their panel.
//
// It comes from the client's own image (a separate square icon, or the logo
// when the logo itself is square), checked ONCE when the agency saves it:
// the bytes are sniffed for the real format and pixel size, because a
// manifest that promises a 512x512 PNG and serves a wide wordmark makes
// Chrome refuse to install the app at all. Anything that doesn't pass keeps
// Kaleido's icons.
//
// Import-free and pure (the network read lives in lib/branding/fetch.ts):
// the unit tests run it under Node's type stripping.

export type ImageKind = "png" | "jpeg" | "gif" | "webp" | "svg" | "ico" | "avif";

export interface ImageInfo {
  kind: ImageKind;
  /** Pixels (raster) or viewBox / width units (SVG); null when unknown. */
  width: number | null;
  height: number | null;
}

export type AppIconType = "image/png" | "image/webp" | "image/svg+xml";

/** Stored in clients.app_icon (migration 0048), re-validated on every read. */
export interface AppIcon {
  url: string;
  type: AppIconType;
  /** Edge in px of a square raster icon; null for SVG (scales to any size). */
  size: number | null;
  /** The separate icon field, or the logo (then the logo is square). */
  from: "icon" | "logo";
}

/** Chrome's floor for an installable app icon. */
export const APP_ICON_MIN = 144;
const URL_MAX = 500;

// ---------------------------------------------------------------------------
// Sniffing

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...Array.from(b.subarray(i, i + n)));

function sniffPng(b: Uint8Array): ImageInfo | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 8 || !sig.every((v, i) => b[i] === v)) return null;
  // IHDR is always the first chunk: length(4) "IHDR"(4) width(4) height(4).
  if (b.length < 24 || ascii(b, 12, 4) !== "IHDR") return { kind: "png", width: null, height: null };
  return { kind: "png", width: u32be(b, 16), height: u32be(b, 20) };
}

function sniffGif(b: Uint8Array): ImageInfo | null {
  if (b.length < 10 || !/^GIF8[79]a$/.test(ascii(b, 0, 6))) return null;
  return { kind: "gif", width: u16le(b, 6), height: u16le(b, 8) };
}

function sniffWebp(b: Uint8Array): ImageInfo | null {
  if (b.length < 16 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8 " && b.length >= 30) {
    // Lossy: a 3-byte frame tag and the start code 9d 01 2a, then 14-bit sizes.
    return { kind: "webp", width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L" && b.length >= 25 && b[20] === 0x2f) {
    // Lossless: 14 bits width-1, 14 bits height-1, little-endian bit stream.
    const width = 1 + (((b[22] & 0x3f) << 8) | b[21]);
    const height = 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6));
    return { kind: "webp", width, height };
  }
  if (chunk === "VP8X" && b.length >= 30) {
    // Extended: 24-bit canvas width-1 and height-1.
    return { kind: "webp", width: 1 + u24le(b, 24), height: 1 + u24le(b, 27) };
  }
  return { kind: "webp", width: null, height: null };
}

function sniffJpeg(b: Uint8Array): ImageInfo | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) break;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    // Standalone markers carry no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    const length = u16be(b, i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof && i + 8 < b.length) return { kind: "jpeg", width: u16be(b, i + 7), height: u16be(b, i + 5) };
    if (marker === 0xda || length < 2) break; // image data starts: no frame header found
    i += 2 + length;
  }
  return { kind: "jpeg", width: null, height: null };
}

function sniffIco(b: Uint8Array): ImageInfo | null {
  if (b.length < 6 || b[0] !== 0 || b[1] !== 0 || b[2] !== 1 || b[3] !== 0) return null;
  const count = u16le(b, 4);
  if (count === 0 || count > 64) return null;
  let width = 0;
  let height = 0;
  for (let k = 0; k < count; k++) {
    const e = 6 + 16 * k;
    if (e + 2 > b.length) break;
    // 0 means 256.
    const w = b[e] || 256;
    const h = b[e + 1] || 256;
    if (w * h > width * height) {
      width = w;
      height = h;
    }
  }
  return { kind: "ico", width: width || null, height: height || null };
}

function sniffAvif(b: Uint8Array): ImageInfo | null {
  if (b.length < 12 || ascii(b, 4, 4) !== "ftyp") return null;
  const brand = ascii(b, 8, 4);
  return brand === "avif" || brand === "avis" ? { kind: "avif", width: null, height: null } : null;
}

/** "24", "24px", "24.5" -> number; "100%", "2em", "auto" -> null. */
function svgLength(value: string | undefined): number | null {
  if (!value) return null;
  const m = /^\s*([0-9]*\.?[0-9]+)\s*(px)?\s*$/i.exec(value);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function sniffSvg(b: Uint8Array): ImageInfo | null {
  const text = new TextDecoder("utf-8").decode(b.subarray(0, 64 * 1024));
  // The root element: skip a BOM, the XML declaration, comments and a doctype.
  const head = text.replace(/^\uFEFF/, "");
  const start = /^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:(?:<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*<svg(?=[\s>/])/i.exec(head);
  if (!start) return null;
  const tagEnd = head.indexOf(">", start[0].length);
  const tag = head.slice(start[0].length, tagEnd < 0 ? undefined : tagEnd);
  const attr = (name: string) => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
    return m ? (m[2] ?? m[3]) : undefined;
  };
  const viewBox = attr("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (viewBox && viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    return { kind: "svg", width: viewBox[2], height: viewBox[3] };
  }
  return { kind: "svg", width: svgLength(attr("width")), height: svgLength(attr("height")) };
}

/** Format and size from the first bytes of an image; null when it isn't one. */
export function sniffImage(bytes: Uint8Array): ImageInfo | null {
  return (
    sniffPng(bytes) ??
    sniffGif(bytes) ??
    sniffWebp(bytes) ??
    sniffJpeg(bytes) ??
    sniffIco(bytes) ??
    sniffAvif(bytes) ??
    sniffSvg(bytes)
  );
}

// ---------------------------------------------------------------------------
// Rules

const TYPE: Partial<Record<ImageKind, AppIconType>> = {
  png: "image/png",
  webp: "image/webp",
  svg: "image/svg+xml",
};

const KIND_LABEL: Record<ImageKind, string> = {
  png: "PNG",
  jpeg: "JPG",
  gif: "GIF",
  webp: "WebP",
  svg: "SVG",
  ico: "ICO",
  avif: "AVIF",
};

/**
 * Why this image can't be the app icon (Polish, for the settings card), or
 * null when it can: a square PNG / WebP of at least 144 px, or a square SVG.
 */
export function appIconProblem(info: ImageInfo | null): string | null {
  if (!info) return "Nie udało się odczytać obrazka - link nie prowadzi do grafiki albo serwer nie pozwala jej pobrać.";
  if (!TYPE[info.kind]) return `Ikona musi być w PNG, WebP albo SVG (ten plik to ${KIND_LABEL[info.kind]}).`;
  const { width: w, height: h } = info;
  if (!w || !h) {
    return info.kind === "svg"
      ? "To SVG nie podaje wymiarów (viewBox), więc nie wiemy, czy jest kwadratowe."
      : "Nie udało się odczytać wymiarów obrazka.";
  }
  if (info.kind === "svg") {
    return Math.abs(w - h) <= Math.max(w, h) * 0.005 ? null : "Ikona musi być kwadratowa (to SVG nie jest).";
  }
  if (w !== h) return `Ikona musi być kwadratowa (ta ma ${w}×${h} px).`;
  if (w < APP_ICON_MIN) {
    return `Ikona musi mieć co najmniej ${APP_ICON_MIN}×${APP_ICON_MIN} px (ta ma ${w}×${h}). Najlepiej 512×512.`;
  }
  return null;
}

/** An https URL we'd put in <link href> and the manifest, or null. */
function safeIconUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v.length > URL_MAX || /\s/.test(v)) return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The app icon for an image that passed appIconProblem, else null. */
export function appIconFrom(url: string, info: ImageInfo | null, from: AppIcon["from"]): AppIcon | null {
  const safe = safeIconUrl(url);
  if (!safe || !info || appIconProblem(info) !== null) return null;
  const type = TYPE[info.kind]!;
  return { url: safe, type, size: info.kind === "svg" ? null : info.width, from };
}

/** clients.app_icon as stored, re-checked (a hand-edited row, an old shape). */
export function parseAppIcon(value: unknown): AppIcon | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const url = safeIconUrl(v.url);
  const type = v.type === "image/png" || v.type === "image/webp" || v.type === "image/svg+xml" ? v.type : null;
  const size =
    typeof v.size === "number" && Number.isInteger(v.size) && v.size >= APP_ICON_MIN && v.size <= 8192 ? v.size : null;
  const from = v.from === "icon" || v.from === "logo" ? v.from : null;
  if (!url || !type || !from) return null;
  // A raster icon without a known size would be declared wrongly: drop it.
  if (type !== "image/svg+xml" && size === null) return null;
  return { url, type, size: type === "image/svg+xml" ? null : size, from };
}

/** The `sizes` value for a link / manifest entry. */
export function iconSizes(icon: AppIcon): string {
  return icon.size ? `${icon.size}x${icon.size}` : "any";
}

// "Do akceptacji": the agency uploads ad designs, the client approves each
// one or asks for changes. Everything here is pure and import-free - the
// upload form (browser), the Server Actions and the unit tests (Node's type
// stripping) share it, so a limit or a message is defined exactly once.
// The SQL side (migration 0050_creative_approvals.sql) repeats the values.

export const APPROVALS_MIGRATION = "0050_creative_approvals.sql";
/** Step 2: corrected versions ("Wyślij poprawioną wersję"). */
export const APPROVALS_VERSIONS_MIGRATION = "0053_creative_approval_versions.sql";
/** Private Storage bucket; files are shown through server-made signed URLs only. */
export const APPROVALS_BUCKET = "creative-approvals";

export const APPROVAL_STATUSES = ["pending", "approved", "changes_requested"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export type Decision = Exclude<ApprovalStatus, "pending">;

export const STATUS_LABEL: Record<ApprovalStatus, string> = {
  pending: "Czeka na decyzję",
  approved: "Zaakceptowane",
  changes_requested: "Poprawki",
};

export const PLACEMENTS = ["meta_feed", "meta_stories", "google_display"] as const;
export type Placement = (typeof PLACEMENTS)[number];

export const PLACEMENT_LABEL: Record<Placement, string> = {
  meta_feed: "Meta · feed",
  meta_stories: "Meta · stories",
  google_display: "Google · display",
};

export type MediaKind = "image" | "video";

/** The only formats accepted (the bucket's allowed_mime_types match). */
export const ALLOWED_MIME: Readonly<Record<string, { kind: MediaKind; ext: string }>> = {
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/png": { kind: "image", ext: "png" },
  "image/webp": { kind: "image", ext: "webp" },
  "image/gif": { kind: "image", ext: "gif" },
  "video/mp4": { kind: "video", ext: "mp4" },
  "video/quicktime": { kind: "video", ext: "mov" },
  "video/webm": { kind: "video", ext: "webm" },
};

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

const MB = 1024 * 1024;
export const MAX_BYTES: Readonly<Record<MediaKind, number>> = { image: 10 * MB, video: 50 * MB };
/** For the file input's accept attribute. */
export const ACCEPT_ATTR = [...Object.keys(ALLOWED_MIME), ".mov"].join(",");
/** One line under the drop zone. */
export const LIMITS_HINT = "JPG, PNG, WebP, GIF do 10 MB · MP4, MOV, WebM do 50 MB";

export const MAX_FILES_PER_BATCH = 20;
export const TITLE_MAX = 120;
export const CAPTION_MAX = 2200;
export const BATCH_NAME_MAX = 120;
export const COMMENT_MAX = 2000;
/** "ok" is not something the agency can act on; three letters at least. */
export const COMMENT_MIN = 3;

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Polish plural: 1 projekt, 2 projekty, 5 projektów, 22 projekty. */
export function plPlural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n);
  if (abs === 1) return one;
  const last = abs % 10;
  const lastTwo = abs % 100;
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
}

export function projectsCount(n: number): string {
  return `${n} ${plPlural(n, "projekt", "projekty", "projektów")}`;
}

/** "8,4 MB", "640 KB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / MB;
  return `${(mb < 10 ? mb.toFixed(1) : Math.round(mb).toString()).replace(".", ",")} MB`;
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).trim().toLowerCase();
}

/**
 * The type a file really gets stored as. Browsers leave `type` empty for
 * some files (a .mov on Windows), so the extension decides then; a type the
 * browser did name has to be on the list itself.
 */
export function resolveMime(name: string, type: string | null | undefined): string | null {
  const t = (type ?? "").trim().toLowerCase();
  if (t) return ALLOWED_MIME[t] ? t : null;
  return MIME_BY_EXT[extOf(name)] ?? null;
}

export function kindOfMime(mime: string | null | undefined): MediaKind | null {
  return (mime && ALLOWED_MIME[mime.toLowerCase()]?.kind) || null;
}

/** Can this file go up? Same answer in the form and in the Server Action. */
export function validateUploadFile(file: {
  name: string;
  type?: string | null;
  size: number;
}): Result<{ mime: string; kind: MediaKind; ext: string }> {
  const mime = resolveMime(file.name, file.type);
  if (!mime) {
    const ext = extOf(file.name);
    if (ext === "heic" || ext === "heif") {
      return { ok: false, error: "Zdjęcia HEIC z iPhone'a zapisz jako JPG albo PNG i dodaj ponownie." };
    }
    return { ok: false, error: `Ten format nie jest obsługiwany. Dozwolone: ${LIMITS_HINT}.` };
  }
  const { kind, ext } = ALLOWED_MIME[mime];
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: "Plik jest pusty." };
  }
  if (file.size > MAX_BYTES[kind]) {
    return {
      ok: false,
      error: `Plik ma ${formatBytes(file.size)} - ${kind === "video" ? "film" : "grafika"} może mieć najwyżej ${formatBytes(MAX_BYTES[kind])}.`,
    };
  }
  return { ok: true, value: { mime, kind, ext } };
}

/**
 * A first guess at the placement from the design's shape, so the agency
 * rarely has to pick it: 9:16 is a story, 1:1 / 4:5 a feed post, a wide
 * banner Google display. Anything in between stays unset.
 */
export function guessPlacement(width: number, height: number): Placement | null {
  if (!(width > 0) || !(height > 0)) return null;
  const ratio = width / height;
  if (ratio <= 0.7) return "meta_stories";
  if (ratio >= 0.75 && ratio <= 1.05) return "meta_feed";
  if (ratio >= 1.5) return "google_display";
  return null;
}

/** "wiosna_feed-1080x1350_v2.png" -> "Wiosna feed 1080x1350 v2". */
export function titleFromFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  if (!stem) return "Projekt";
  const title = stem.charAt(0).toLocaleUpperCase("pl-PL") + stem.slice(1);
  return title.slice(0, TITLE_MAX).trim();
}

// Trim, collapse runs of blank lines, drop control characters (but keep the
// line breaks a caption is written with).
function cleanText(value: unknown, multiline: boolean): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  let v = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  v = multiline ? v.replace(/\n{3,}/g, "\n\n") : v.replace(/\s+/g, " ");
  return v.trim();
}

export interface UploadMeta {
  title: string;
  caption: string | null;
  placement: Placement | null;
  batchName: string | null;
}

/** The per-file fields of the upload form, cleaned. */
export function validateUploadMeta(input: {
  title?: unknown;
  caption?: unknown;
  placement?: unknown;
  batchName?: unknown;
}): Result<UploadMeta> {
  const title = cleanText(input.title, false);
  if (!title) return { ok: false, error: "Każdy projekt potrzebuje tytułu." };
  if (title.length > TITLE_MAX) {
    return { ok: false, error: `Tytuł może mieć najwyżej ${TITLE_MAX} znaków.` };
  }
  const caption = cleanText(input.caption, true);
  if (caption.length > CAPTION_MAX) {
    return { ok: false, error: `Tekst reklamy może mieć najwyżej ${CAPTION_MAX} znaków.` };
  }
  const batchName = cleanText(input.batchName, false);
  if (batchName.length > BATCH_NAME_MAX) {
    return { ok: false, error: `Nazwa zestawu może mieć najwyżej ${BATCH_NAME_MAX} znaków.` };
  }
  const rawPlacement = typeof input.placement === "string" ? input.placement.trim() : "";
  if (rawPlacement && !(PLACEMENTS as readonly string[]).includes(rawPlacement)) {
    return { ok: false, error: "Nieznane miejsce emisji." };
  }
  return {
    ok: true,
    value: {
      title,
      caption: caption || null,
      placement: (rawPlacement || null) as Placement | null,
      batchName: batchName || null,
    },
  };
}

/** Only a pending design can be decided, and only once. */
export function canTransition(from: ApprovalStatus, to: ApprovalStatus): boolean {
  return from === "pending" && to !== "pending";
}

/**
 * The client's click. "Akceptuję" may carry a note; "Poprawki" must say what
 * to change - the agency gets it word for word in the e-mail.
 */
export function decide(
  current: ApprovalStatus,
  decision: string,
  comment: unknown
): Result<{ status: Decision; comment: string | null }> {
  if (decision !== "approved" && decision !== "changes_requested") {
    return { ok: false, error: "Nieznana decyzja." };
  }
  if (!canTransition(current, decision)) {
    return { ok: false, error: "Ten projekt ma już decyzję - odśwież stronę." };
  }
  const text = cleanText(comment, true);
  if (text.length > COMMENT_MAX) {
    return { ok: false, error: `Uwagi mogą mieć najwyżej ${COMMENT_MAX} znaków.` };
  }
  if (decision === "changes_requested" && text.length < COMMENT_MIN) {
    return { ok: false, error: "Napisz, co poprawić - agencja dostanie to w wiadomości." };
  }
  return { ok: true, value: { status: decision, comment: text || null } };
}

export function isApprovalStatus(v: unknown): v is ApprovalStatus {
  return typeof v === "string" && (APPROVAL_STATUSES as readonly string[]).includes(v);
}

export function isPlacement(v: unknown): v is Placement {
  return typeof v === "string" && (PLACEMENTS as readonly string[]).includes(v);
}

export function countByStatus(items: ReadonlyArray<{ status: ApprovalStatus }>): Record<ApprovalStatus, number> & {
  total: number;
} {
  const out = { pending: 0, approved: 0, changes_requested: 0, total: items.length };
  for (const i of items) out[i.status] += 1;
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** "<client>/<batch>/<file>.<ext>": the client's folder comes first (Storage policy). */
export function buildStoragePath(clientId: string, batchId: string, fileId: string, ext: string): string {
  return `${clientId}/${batchId}/${fileId}.${ext}`;
}

/** The parts of a path this feature made, or null for anything else. */
export function parseStoragePath(
  path: string
): { clientId: string; batchId: string; fileId: string; ext: string } | null {
  const parts = path.split("/");
  if (parts.length !== 3) return null;
  const [clientId, batchId, file] = parts;
  const dot = file.lastIndexOf(".");
  if (dot < 0) return null;
  const fileId = file.slice(0, dot);
  const ext = file.slice(dot + 1);
  const known = Object.values(ALLOWED_MIME).some((m) => m.ext === ext);
  if (!isUuid(clientId) || !isUuid(batchId) || !isUuid(fileId) || !known) return null;
  return { clientId: clientId.toLowerCase(), batchId: batchId.toLowerCase(), fileId: fileId.toLowerCase(), ext };
}

/** One design as the tab shows it (the row plus a signed URL). */
export interface ApprovalItem {
  id: string;
  batchId: string;
  batchName: string | null;
  title: string;
  caption: string | null;
  placement: Placement | null;
  mime: string;
  kind: MediaKind;
  sizeBytes: number;
  status: ApprovalStatus;
  comment: string | null;
  decidedAt: string | null;
  /** Who decided, as shown ("ania@firma.pl", "Link z hasłem"); null = unknown. */
  decidedBy: string | null;
  createdAt: string;
  /** Short-lived signed URL; null when it could not be made. */
  url: string | null;
  /** The version this one replaces (migration 0053); null for a first version. */
  parentId: string | null;
  /** 1 for a first version (and before migration 0053). */
  version: number;
}

export interface ApprovalBatch<T extends Pick<ApprovalItem, "batchId" | "batchName" | "createdAt">> {
  batchId: string;
  batchName: string | null;
  /** When the zestaw was sent (its first file). */
  createdAt: string;
  items: T[];
}

/**
 * Pending designs grouped by zestaw: newest zestaw first, files in the
 * order they were sent - the order the agency meant them to be seen in.
 */
export function groupByBatch<T extends Pick<ApprovalItem, "batchId" | "batchName" | "createdAt">>(
  items: readonly T[]
): ApprovalBatch<T>[] {
  const map = new Map<string, ApprovalBatch<T>>();
  for (const item of items) {
    const b = map.get(item.batchId);
    if (b) {
      b.items.push(item);
      if (item.createdAt < b.createdAt) b.createdAt = item.createdAt;
      if (!b.batchName && item.batchName) b.batchName = item.batchName;
    } else {
      map.set(item.batchId, { batchId: item.batchId, batchName: item.batchName, createdAt: item.createdAt, items: [item] });
    }
  }
  const batches = [...map.values()];
  for (const b of batches) b.items.sort((a, c) => a.createdAt.localeCompare(c.createdAt));
  return batches.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The pending queue in the order the tab walks through it. */
export function pendingQueue<T extends ApprovalItem>(items: readonly T[]): T[] {
  return groupByBatch(latestVersions(items).filter((i) => i.status === "pending")).flatMap((b) => b.items);
}

/**
 * Decided designs, latest decision first. A version replaced by a newer one
 * is left out: it shows in that version's history instead.
 */
export function decidedHistory<T extends ApprovalItem>(items: readonly T[]): T[] {
  return latestVersions(items)
    .filter((i) => i.status !== "pending")
    .sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt));
}

/**
 * After a decision: the next design to show - the one after it in the
 * queue, else the one before, else none.
 */
export function nextAfter<T extends { id: string }>(queue: readonly T[], decidedId: string): string | null {
  const i = queue.findIndex((q) => q.id === decidedId);
  if (i < 0) return queue[0]?.id ?? null;
  return queue[i + 1]?.id ?? queue[i - 1]?.id ?? null;
}

/**
 * Whether the tab shows up in the nav: the agency always (it uploads there,
 * or learns the database needs updating); a client once something was sent.
 */
export function showApprovalsTab(input: { isAgency: boolean; available: boolean; total: number }): boolean {
  if (input.isAgency) return true;
  return input.available && input.total > 0;
}

// ---------------------------------------------------------------- versions

export const MAX_VERSION = 999;

/** "Wersja 2". */
export function versionLabel(n: number): string {
  return `Wersja ${n}`;
}

type Versioned = { id: string; parentId: string | null };

/** Ids of designs a newer version replaced (they live on in its history). */
export function supersededIds(items: readonly Versioned[]): Set<string> {
  const ids = new Set(items.map((i) => i.id));
  const out = new Set<string>();
  for (const i of items) if (i.parentId && ids.has(i.parentId) && i.parentId !== i.id) out.add(i.parentId);
  return out;
}

/** Only the newest version of every design: what the queue and history list. */
export function latestVersions<T extends Versioned>(items: readonly T[]): T[] {
  const gone = supersededIds(items);
  return items.filter((i) => !gone.has(i.id));
}

/**
 * Every version of the design `id` belongs to, oldest first and ending with
 * `id` itself. Walks parent links only (newer versions of `id` are not
 * included); stops on a loop or a parent outside the loaded rows.
 */
export function versionChain<T extends Versioned>(items: readonly T[], id: string): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const chain: T[] = [];
  const seen = new Set<string>();
  let cur = byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return chain;
}

/**
 * Can the agency send a corrected version of this design? Only of one the
 * client sent back with "Poprawki", and only once - a newer version already
 * waiting takes its place.
 */
export function canRevise(item: { status: ApprovalStatus; version: number }, hasNewerVersion: boolean): boolean {
  return item.status === "changes_requested" && !hasNewerVersion && item.version < MAX_VERSION;
}

/** Designs sent back with "Poprawki" that still wait for the agency's new version. */
export function awaitingRevision<T extends ApprovalItem>(items: readonly T[]): T[] {
  return latestVersions(items)
    .filter((i) => i.status === "changes_requested")
    .sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt));
}

/**
 * What the client asked for last time: the comment on the version right
 * before this one, when that version was sent back with "Poprawki".
 */
export function previousRequest<T extends ApprovalItem>(
  items: readonly T[],
  item: T
): { version: number; comment: string } | null {
  if (!item.parentId) return null;
  const parent = items.find((i) => i.id === item.parentId);
  if (!parent || parent.status !== "changes_requested" || !parent.comment?.trim()) return null;
  return { version: parent.version, comment: parent.comment.trim() };
}

// ------------------------------------------------------------ whole zestaw

/** The pending designs of one zestaw, in the order they were sent. */
export function pendingInBatch<T extends ApprovalItem>(items: readonly T[], batchId: string): T[] {
  return pendingQueue(items).filter((i) => i.batchId === batchId);
}

/** A zestaw is approved in one go with a confirm step; this many ids at most. */
export const MAX_BATCH_DECISION = 100;

/**
 * The ids the client confirmed in "Akceptuję cały zestaw": only what they
 * saw goes through - a design added to the zestaw after the page loaded is
 * not approved blindly.
 */
export function batchDecisionIds(ids: unknown): Result<string[]> {
  if (!Array.isArray(ids) || !ids.length) return { ok: false, error: "Brak projektów do akceptacji." };
  const out: string[] = [];
  for (const id of ids) {
    if (!isUuid(id)) return { ok: false, error: "Nieprawidłowe dane." };
    const v = id.toLowerCase();
    if (!out.includes(v)) out.push(v);
  }
  if (out.length > MAX_BATCH_DECISION) {
    return { ok: false, error: `Naraz można zaakceptować najwyżej ${MAX_BATCH_DECISION} projektów.` };
  }
  return { ok: true, value: out };
}

/**
 * A read or write that failed because migration 0053 hasn't run (no
 * parent_id / version column): the step-1 behaviour stays.
 */
export function isMissingVersionColumns(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (code === "42703" || code === "PGRST204") return true;
  return /\b(parent_id|version)\b/.test(error.message ?? "") && /column/i.test(error.message ?? "");
}

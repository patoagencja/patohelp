import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  ALLOWED_MIME,
  MAX_BATCH_DECISION,
  MAX_BYTES,
  awaitingRevision,
  batchDecisionIds,
  buildStoragePath,
  canRevise,
  canTransition,
  countByStatus,
  decide,
  decidedHistory,
  formatBytes,
  groupByBatch,
  guessPlacement,
  isMissingVersionColumns,
  isPlacement,
  kindOfMime,
  latestVersions,
  nextAfter,
  parseStoragePath,
  pendingInBatch,
  pendingQueue,
  previousRequest,
  plPlural,
  projectsCount,
  resolveMime,
  showApprovalsTab,
  supersededIds,
  titleFromFileName,
  validateUploadFile,
  validateUploadMeta,
  versionChain,
  versionLabel,
  type ApprovalItem,
  type ApprovalStatus,
} from "./rules.ts";

const C = "11111111-1111-4111-8111-111111111111";
const B1 = "22222222-2222-4222-8222-222222222222";
const B2 = "33333333-3333-4333-8333-333333333333";
const F = "44444444-4444-4444-8444-444444444444";

function item(over: Partial<ApprovalItem> & { id: string }): ApprovalItem {
  return {
    batchId: B1,
    batchName: null,
    title: over.id,
    caption: null,
    placement: null,
    mime: "image/png",
    kind: "image",
    sizeBytes: 1000,
    status: "pending",
    comment: null,
    decidedAt: null,
    decidedBy: null,
    createdAt: "2026-12-30T10:00:00Z",
    url: null,
    parentId: null,
    version: 1,
    ...over,
  };
}

describe("plPlural / projectsCount", () => {
  test("Polish plural forms", () => {
    assert.equal(projectsCount(1), "1 projekt");
    assert.equal(projectsCount(2), "2 projekty");
    assert.equal(projectsCount(4), "4 projekty");
    assert.equal(projectsCount(5), "5 projektów");
    assert.equal(projectsCount(12), "12 projektów");
    assert.equal(projectsCount(14), "14 projektów");
    assert.equal(projectsCount(22), "22 projekty");
    assert.equal(projectsCount(0), "0 projektów");
    assert.equal(plPlural(113, "a", "b", "c"), "c");
  });
});

describe("formatBytes", () => {
  test("KB under a megabyte, one decimal under 10 MB", () => {
    assert.equal(formatBytes(0), "0 KB");
    assert.equal(formatBytes(300), "1 KB");
    assert.equal(formatBytes(640 * 1024), "640 KB");
    assert.equal(formatBytes(8.42 * 1024 * 1024), "8,4 MB");
    assert.equal(formatBytes(MAX_BYTES.video), "50 MB");
    assert.equal(formatBytes(MAX_BYTES.image), "10 MB");
  });
});

describe("resolveMime / kindOfMime", () => {
  test("a named type must be on the list", () => {
    assert.equal(resolveMime("a.png", "image/png"), "image/png");
    assert.equal(resolveMime("a.PNG", "IMAGE/PNG"), "image/png");
    assert.equal(resolveMime("a.svg", "image/svg+xml"), null);
    // The browser's type wins over a misleading extension.
    assert.equal(resolveMime("a.png", "text/html"), null);
  });
  test("an empty type falls back to the extension", () => {
    assert.equal(resolveMime("film.MOV", ""), "video/quicktime");
    assert.equal(resolveMime("film.m4v", undefined), "video/mp4");
    assert.equal(resolveMime("photo.jpeg", null), "image/jpeg");
    assert.equal(resolveMime("noext", ""), null);
    assert.equal(resolveMime("doc.pdf", ""), null);
  });
  test("kinds", () => {
    assert.equal(kindOfMime("video/webm"), "video");
    assert.equal(kindOfMime("image/gif"), "image");
    assert.equal(kindOfMime("application/pdf"), null);
    assert.equal(kindOfMime(null), null);
  });
});

describe("validateUploadFile", () => {
  test("accepts allowed files within limits", () => {
    const r = validateUploadFile({ name: "feed.jpg", type: "image/jpeg", size: 2 * 1024 * 1024 });
    assert.deepEqual(r, { ok: true, value: { mime: "image/jpeg", kind: "image", ext: "jpg" } });
    const v = validateUploadFile({ name: "reel.mp4", type: "video/mp4", size: MAX_BYTES.video });
    assert.equal(v.ok, true);
  });
  test("images are capped at 10 MB, videos at 50 MB", () => {
    const img = validateUploadFile({ name: "big.png", type: "image/png", size: MAX_BYTES.image + 1 });
    assert.equal(img.ok, false);
    if (!img.ok) assert.match(img.error, /grafika może mieć najwyżej 10 MB/);
    const vid = validateUploadFile({ name: "big.mp4", type: "video/mp4", size: MAX_BYTES.video + 1 });
    assert.equal(vid.ok, false);
    if (!vid.ok) assert.match(vid.error, /film może mieć najwyżej 50 MB/);
    // A 20 MB video is fine even though a 20 MB image is not.
    assert.equal(validateUploadFile({ name: "a.mp4", type: "video/mp4", size: 20 * 1024 * 1024 }).ok, true);
    assert.equal(validateUploadFile({ name: "a.png", type: "image/png", size: 20 * 1024 * 1024 }).ok, false);
  });
  test("rejects empty files, unknown formats, and explains HEIC", () => {
    assert.equal(validateUploadFile({ name: "a.png", type: "image/png", size: 0 }).ok, false);
    const svg = validateUploadFile({ name: "logo.svg", type: "image/svg+xml", size: 100 });
    assert.equal(svg.ok, false);
    if (!svg.ok) assert.match(svg.error, /nie jest obsługiwany/);
    const heic = validateUploadFile({ name: "IMG_1.HEIC", type: "", size: 100 });
    assert.equal(heic.ok, false);
    if (!heic.ok) assert.match(heic.error, /HEIC/);
  });
  test("every allowed type has a unique extension", () => {
    const exts = Object.values(ALLOWED_MIME).map((m) => m.ext);
    assert.equal(new Set(exts).size, exts.length);
  });
});

describe("guessPlacement", () => {
  test("reads the usual ad shapes", () => {
    assert.equal(guessPlacement(1080, 1920), "meta_stories");
    assert.equal(guessPlacement(1080, 1350), "meta_feed");
    assert.equal(guessPlacement(1080, 1080), "meta_feed");
    assert.equal(guessPlacement(1200, 628), "google_display");
    assert.equal(guessPlacement(728, 90), "google_display");
  });
  test("leaves odd shapes and unknown sizes unset", () => {
    assert.equal(guessPlacement(1200, 1000), null);
    assert.equal(guessPlacement(720, 1000), null);
    assert.equal(guessPlacement(0, 100), null);
    assert.equal(guessPlacement(Number.NaN, 100), null);
  });
});

describe("titleFromFileName", () => {
  test("turns a file name into a readable title", () => {
    assert.equal(titleFromFileName("wiosna_feed-1080x1350_v2.png"), "Wiosna feed 1080x1350 v2");
    assert.equal(titleFromFileName("łazienka.jpg"), "Łazienka");
    assert.equal(titleFromFileName(".png"), "Png");
    assert.equal(titleFromFileName("___.png"), "Projekt");
    assert.ok(titleFromFileName(`${"a".repeat(300)}.png`).length <= 120);
  });
});

describe("validateUploadMeta", () => {
  test("cleans and normalises the fields", () => {
    const r = validateUploadMeta({
      title: "  Wiosna \n feed  ",
      caption: "Linia 1\r\n\r\n\r\n\r\nLinia 2  ",
      placement: "meta_stories",
      batchName: "  Kampania   wiosenna ",
    });
    assert.deepEqual(r, {
      ok: true,
      value: { title: "Wiosna feed", caption: "Linia 1\n\nLinia 2", placement: "meta_stories", batchName: "Kampania wiosenna" },
    });
  });
  test("optional fields become null", () => {
    const r = validateUploadMeta({ title: "A", caption: "   ", placement: "", batchName: undefined });
    assert.deepEqual(r, { ok: true, value: { title: "A", caption: null, placement: null, batchName: null } });
  });
  test("rejects a missing title, unknown placement and overlong text", () => {
    assert.equal(validateUploadMeta({ title: "   " }).ok, false);
    assert.equal(validateUploadMeta({ title: "A", placement: "tiktok_feed" }).ok, false);
    assert.equal(validateUploadMeta({ title: "a".repeat(121) }).ok, false);
    assert.equal(validateUploadMeta({ title: "A", caption: "a".repeat(2201) }).ok, false);
    assert.equal(validateUploadMeta({ title: "A", batchName: "a".repeat(121) }).ok, false);
    assert.equal(validateUploadMeta({ title: 42 }).ok, false);
  });
  test("strips control characters", () => {
    const r = validateUploadMeta({ title: "A\u0000B\u0007" });
    assert.deepEqual(r.ok && r.value.title, "AB");
  });
});

describe("canTransition / decide", () => {
  test("only pending designs can be decided", () => {
    const all: ApprovalStatus[] = ["pending", "approved", "changes_requested"];
    for (const from of all) {
      for (const to of all) {
        assert.equal(canTransition(from, to), from === "pending" && to !== "pending", `${from}->${to}`);
      }
    }
  });
  test("approve with or without a note", () => {
    assert.deepEqual(decide("pending", "approved", ""), { ok: true, value: { status: "approved", comment: null } });
    assert.deepEqual(decide("pending", "approved", "  Super!  "), {
      ok: true,
      value: { status: "approved", comment: "Super!" },
    });
  });
  test("changes need a real comment", () => {
    assert.equal(decide("pending", "changes_requested", "").ok, false);
    assert.equal(decide("pending", "changes_requested", " ok ").ok, false);
    assert.deepEqual(decide("pending", "changes_requested", "Większe logo"), {
      ok: true,
      value: { status: "changes_requested", comment: "Większe logo" },
    });
    assert.equal(decide("pending", "changes_requested", "a".repeat(2001)).ok, false);
  });
  test("a second decision and unknown decisions are refused", () => {
    const again = decide("approved", "changes_requested", "Jednak poprawki");
    assert.equal(again.ok, false);
    if (!again.ok) assert.match(again.error, /ma już decyzję/);
    assert.equal(decide("pending", "pending", "").ok, false);
    assert.equal(decide("pending", "rejected", "").ok, false);
  });
});

describe("countByStatus", () => {
  test("counts each status", () => {
    const counts = countByStatus([
      { status: "pending" },
      { status: "pending" },
      { status: "approved" },
      { status: "changes_requested" },
    ]);
    assert.deepEqual(counts, { pending: 2, approved: 1, changes_requested: 1, total: 4 });
    assert.deepEqual(countByStatus([]), { pending: 0, approved: 0, changes_requested: 0, total: 0 });
  });
});

describe("storage paths", () => {
  test("round trip", () => {
    const path = buildStoragePath(C, B1, F, "mp4");
    assert.equal(path, `${C}/${B1}/${F}.mp4`);
    assert.deepEqual(parseStoragePath(path), { clientId: C, batchId: B1, fileId: F, ext: "mp4" });
  });
  test("rejects anything this feature did not make", () => {
    assert.equal(parseStoragePath(`${C}/${B1}/${F}.exe`), null);
    assert.equal(parseStoragePath(`${C}/${B1}/${F}`), null);
    assert.equal(parseStoragePath(`${C}/${F}.png`), null);
    assert.equal(parseStoragePath(`../${B1}/${F}.png`), null);
    assert.equal(parseStoragePath(`${C}/${B1}/x/${F}.png`), null);
    assert.equal(parseStoragePath(`${C}/not-a-uuid/${F}.png`), null);
  });
});

describe("queue and history", () => {
  const items = [
    item({ id: "old-1", batchId: B1, createdAt: "2026-12-28T09:00:00Z" }),
    item({ id: "old-2", batchId: B1, createdAt: "2026-12-28T09:00:05Z", batchName: "Zima" }),
    item({ id: "new-2", batchId: B2, createdAt: "2026-12-30T10:00:05Z" }),
    item({ id: "new-1", batchId: B2, createdAt: "2026-12-30T10:00:00Z", batchName: "Wiosna" }),
    item({ id: "done-a", status: "approved", decidedAt: "2026-12-29T12:00:00Z" }),
    item({ id: "done-b", status: "changes_requested", decidedAt: "2026-12-30T12:00:00Z", comment: "x" }),
  ];

  test("groupByBatch: newest zestaw first, files in sending order, name from any file", () => {
    const batches = groupByBatch(items.filter((i) => i.status === "pending"));
    assert.deepEqual(
      batches.map((b) => [b.batchId, b.batchName, b.createdAt, b.items.map((i) => i.id)]),
      [
        [B2, "Wiosna", "2026-12-30T10:00:00Z", ["new-1", "new-2"]],
        [B1, "Zima", "2026-12-28T09:00:00Z", ["old-1", "old-2"]],
      ]
    );
  });

  test("pendingQueue walks the zestawy in that order", () => {
    assert.deepEqual(
      pendingQueue(items).map((i) => i.id),
      ["new-1", "new-2", "old-1", "old-2"]
    );
  });

  test("decidedHistory: latest decision first", () => {
    assert.deepEqual(
      decidedHistory(items).map((i) => i.id),
      ["done-b", "done-a"]
    );
  });

  test("nextAfter: the following design, else the previous, else none", () => {
    const q = [{ id: "a" }, { id: "b" }, { id: "c" }];
    assert.equal(nextAfter(q, "a"), "b");
    assert.equal(nextAfter(q, "c"), "b");
    assert.equal(nextAfter([{ id: "a" }], "a"), null);
    assert.equal(nextAfter(q, "zzz"), "a");
    assert.equal(nextAfter([], "a"), null);
  });
});

describe("showApprovalsTab", () => {
  test("agency always; a client once something was sent", () => {
    assert.equal(showApprovalsTab({ isAgency: true, available: false, total: 0 }), true);
    assert.equal(showApprovalsTab({ isAgency: false, available: false, total: 0 }), false);
    assert.equal(showApprovalsTab({ isAgency: false, available: true, total: 0 }), false);
    assert.equal(showApprovalsTab({ isAgency: false, available: true, total: 3 }), true);
  });
});

describe("isPlacement", () => {
  test("known placements only", () => {
    assert.equal(isPlacement("google_display"), true);
    assert.equal(isPlacement("meta_reels"), false);
    assert.equal(isPlacement(null), false);
  });
});

describe("versions", () => {
  // v1 sent back, v2 sent back, v3 waiting; another design untouched.
  const items = [
    item({ id: "v1", status: "changes_requested", comment: "Większe logo", decidedAt: "2026-12-27T10:00:00Z", createdAt: "2026-12-26T09:00:00Z" }),
    item({ id: "v2", parentId: "v1", version: 2, status: "changes_requested", comment: "  Inne tło\n ", decidedAt: "2026-12-29T10:00:00Z", createdAt: "2026-12-28T09:00:00Z" }),
    item({ id: "v3", parentId: "v2", version: 3, createdAt: "2026-12-30T09:00:00Z" }),
    item({ id: "solo", createdAt: "2026-12-30T08:00:00Z" }),
    item({ id: "sent-back", status: "changes_requested", comment: "Literówka", decidedAt: "2026-12-30T12:00:00Z" }),
  ];

  test("versionLabel", () => {
    assert.equal(versionLabel(2), "Wersja 2");
  });

  test("supersededIds / latestVersions: only the newest version of each design", () => {
    assert.deepEqual([...supersededIds(items)].sort(), ["v1", "v2"]);
    assert.deepEqual(
      latestVersions(items).map((i) => i.id),
      ["v3", "solo", "sent-back"]
    );
    // A parent outside the loaded rows (cut by the row limit) hides nothing.
    assert.deepEqual(supersededIds([item({ id: "x", parentId: "gone", version: 2 })]).size, 0);
  });

  test("versionChain: oldest first, ending with the design itself", () => {
    assert.deepEqual(
      versionChain(items, "v3").map((i) => i.id),
      ["v1", "v2", "v3"]
    );
    assert.deepEqual(
      versionChain(items, "v2").map((i) => i.id),
      ["v1", "v2"]
    );
    assert.deepEqual(
      versionChain(items, "solo").map((i) => i.id),
      ["solo"]
    );
    assert.deepEqual(versionChain(items, "nope"), []);
  });

  test("versionChain survives a loop in bad data", () => {
    const loop = [item({ id: "a", parentId: "b" }), item({ id: "b", parentId: "a" })];
    assert.deepEqual(
      versionChain(loop, "a").map((i) => i.id),
      ["b", "a"]
    );
  });

  test("queue and history list the newest version only", () => {
    assert.deepEqual(
      pendingQueue(items).map((i) => i.id),
      ["solo", "v3"]
    );
    assert.deepEqual(
      decidedHistory(items).map((i) => i.id),
      ["sent-back"]
    );
  });

  test("canRevise: a design sent back, once, under the version cap", () => {
    assert.equal(canRevise({ status: "changes_requested", version: 1 }, false), true);
    assert.equal(canRevise({ status: "changes_requested", version: 1 }, true), false);
    assert.equal(canRevise({ status: "approved", version: 1 }, false), false);
    assert.equal(canRevise({ status: "pending", version: 2 }, false), false);
    assert.equal(canRevise({ status: "changes_requested", version: 999 }, false), false);
  });

  test("awaitingRevision: sent back and without a newer version, latest decision first", () => {
    assert.deepEqual(
      awaitingRevision(items).map((i) => i.id),
      ["sent-back"]
    );
  });

  test("previousRequest: the comment on the version right before", () => {
    const v3 = items.find((i) => i.id === "v3")!;
    assert.deepEqual(previousRequest(items, v3), { version: 2, comment: "Inne tło" });
    assert.equal(previousRequest(items, items.find((i) => i.id === "solo")!), null);
    // The parent approved with a note is not "what you asked to change".
    const approvedParent = [item({ id: "p", status: "approved", comment: "OK" }), item({ id: "c", parentId: "p", version: 2 })];
    assert.equal(previousRequest(approvedParent, approvedParent[1]), null);
  });
});

describe("whole zestaw", () => {
  test("pendingInBatch: the zestaw's pending designs in sending order", () => {
    const items = [
      item({ id: "b", batchId: B1, createdAt: "2026-12-30T10:00:05Z" }),
      item({ id: "a", batchId: B1, createdAt: "2026-12-30T10:00:00Z" }),
      item({ id: "done", batchId: B1, status: "approved", decidedAt: "2026-12-30T11:00:00Z" }),
      item({ id: "other", batchId: B2 }),
    ];
    assert.deepEqual(
      pendingInBatch(items, B1).map((i) => i.id),
      ["a", "b"]
    );
  });

  test("batchDecisionIds: uuids only, deduplicated, bounded", () => {
    assert.deepEqual(batchDecisionIds([C, F, C.toUpperCase()]), { ok: true, value: [C, F] });
    assert.equal(batchDecisionIds([]).ok, false);
    assert.equal(batchDecisionIds("x").ok, false);
    assert.equal(batchDecisionIds([C, "not-a-uuid"]).ok, false);
    const many = Array.from({ length: MAX_BATCH_DECISION + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    assert.equal(batchDecisionIds(many).ok, false);
    assert.equal(batchDecisionIds(many.slice(0, MAX_BATCH_DECISION)).ok, true);
  });
});

describe("isMissingVersionColumns", () => {
  test("recognises a database without migration 0053", () => {
    assert.equal(isMissingVersionColumns({ code: "42703", message: "column creative_approvals.parent_id does not exist" }), true);
    assert.equal(isMissingVersionColumns({ code: "PGRST204", message: "Could not find the 'version' column" }), true);
    assert.equal(isMissingVersionColumns({ code: "", message: "column \"version\" does not exist" }), true);
    assert.equal(isMissingVersionColumns({ code: "42P01", message: "relation does not exist" }), false);
    assert.equal(isMissingVersionColumns(null), false);
  });
});

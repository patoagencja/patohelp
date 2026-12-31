import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  batchMailKey,
  chunk,
  orphanedObjects,
  reminderKey,
  remindersDue,
  versionMailKey,
  versionMailsDue,
  type ScheduleRow,
} from "./schedule.ts";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const H = 3_600_000;
const D = 24 * H;
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();

function row(over: Partial<ScheduleRow> & { id: string }): ScheduleRow {
  return {
    clientId: "c1",
    batchId: "b1",
    batchName: null,
    title: over.id,
    status: "pending",
    createdAt: iso(4 * D),
    parentId: null,
    version: 1,
    ...over,
  };
}

describe("keys", () => {
  test("one key per zestaw / version", () => {
    assert.equal(batchMailKey("b1"), "approvals-batch-b1");
    assert.equal(reminderKey("b1"), "approvals-reminder-b1");
    assert.equal(versionMailKey("v1"), "approvals-version-v1");
  });
});

describe("remindersDue", () => {
  test("a zestaw waiting 3+ days gets one reminder listing all its pending designs", () => {
    const rows = [
      row({ id: "a", createdAt: iso(4 * D), batchName: "Wiosna" }),
      row({ id: "b", createdAt: iso(4 * D - 1000) }),
      row({ id: "decided", status: "approved" }),
      row({ id: "v2", createdAt: iso(2 * H), parentId: "x", version: 2 }),
    ];
    const due = remindersDue(rows, NOW);
    assert.equal(due.length, 1);
    assert.equal(due[0].batchName, "Wiosna");
    assert.equal(due[0].since, iso(4 * D));
    assert.deepEqual(
      due[0].items.map((i) => i.id),
      ["a", "b", "v2"]
    );
  });

  test("not before 3 days, not after 14, not twice", () => {
    assert.equal(remindersDue([row({ id: "a", createdAt: iso(3 * D - H) })], NOW).length, 0);
    assert.equal(remindersDue([row({ id: "a", createdAt: iso(3 * D) })], NOW).length, 1);
    assert.equal(remindersDue([row({ id: "a", createdAt: iso(15 * D) })], NOW).length, 0);
    assert.equal(remindersDue([row({ id: "a" })], NOW, new Set(["b1"])).length, 0);
    assert.equal(remindersDue([row({ id: "a", createdAt: "nonsense" })], NOW).length, 0);
  });

  test("zestawy of different clients stay apart, oldest first", () => {
    const due = remindersDue(
      [
        row({ id: "a", clientId: "c1", batchId: "b1", createdAt: iso(4 * D) }),
        row({ id: "b", clientId: "c2", batchId: "b2", createdAt: iso(6 * D) }),
      ],
      NOW
    );
    assert.deepEqual(
      due.map((d) => [d.clientId, d.batchId]),
      [
        ["c2", "b2"],
        ["c1", "b1"],
      ]
    );
  });
});

describe("versionMailsDue", () => {
  test("pending versions, grouped per client, once the newest is 15 minutes old", () => {
    const rows = [
      row({ id: "v-a", parentId: "p1", version: 2, createdAt: iso(40 * 60_000) }),
      row({ id: "v-b", parentId: "p2", version: 2, createdAt: iso(20 * 60_000) }),
      row({ id: "first", createdAt: iso(30 * 60_000) }),
      row({ id: "v-other", clientId: "c2", parentId: "p3", version: 3, createdAt: iso(5 * 60_000) }),
    ];
    const due = versionMailsDue(rows, NOW);
    assert.deepEqual([...due.keys()], ["c1"]);
    assert.deepEqual(
      due.get("c1")!.map((r) => r.id),
      ["v-a", "v-b"]
    );
  });

  test("claimed, decided and old versions are left out", () => {
    const rows = [
      row({ id: "claimed", parentId: "p", version: 2, createdAt: iso(H) }),
      row({ id: "decided", parentId: "p", version: 2, status: "approved", createdAt: iso(H) }),
      row({ id: "old", parentId: "p", version: 2, createdAt: iso(49 * H) }),
    ];
    assert.equal(versionMailsDue(rows, NOW, new Set(["claimed"])).size, 0);
  });
});

describe("orphanedObjects", () => {
  const ours = (p: string) => p.startsWith("ok/");
  test("ours, older than 24 h, with no row", () => {
    const out = orphanedObjects(
      [
        { path: "ok/old-orphan.png", createdAt: iso(25 * H) },
        { path: "ok/fresh.png", createdAt: iso(2 * H) },
        { path: "ok/has-row.png", createdAt: iso(30 * D) },
        { path: "elsewhere/old.png", createdAt: iso(30 * D) },
        { path: "ok/unknown-age.png", createdAt: null },
        { path: "ok/bad-date.png", createdAt: "x" },
      ],
      new Set(["ok/has-row.png"]),
      NOW,
      ours
    );
    assert.deepEqual(out, ["ok/old-orphan.png"]);
  });
});

describe("chunk", () => {
  test("bounded pieces", () => {
    assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(chunk([], 100), []);
  });
});

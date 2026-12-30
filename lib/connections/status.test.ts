import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyConnection,
  daysUntil,
  EXPIRING_SOON_DAYS,
  plDays,
  type ConnectionStatusInput,
} from "./status.ts";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const inDays = (n: number) => new Date(NOW + n * 86_400_000).toISOString();

const base: ConnectionStatusInput = {
  connected: true,
  selectedCount: 2,
  expiresAt: null,
  failing: false,
  tokenExpired: false,
  reconnected: false,
  lostAccess: 0,
  now: NOW,
};

test("days to expiry round up and are null without a date", () => {
  assert.equal(daysUntil(inDays(5), NOW), 5);
  assert.equal(daysUntil(new Date(NOW + 4.2 * 86_400_000).toISOString(), NOW), 5);
  assert.equal(daysUntil(inDays(-1), NOW), -1);
  assert.equal(daysUntil(null, NOW), null);
  assert.equal(daysUntil("not a date", NOW), null);
});

test("a healthy connection without an end date works", () => {
  const s = classifyConnection(base);
  assert.equal(s.kind, "ok");
  assert.equal(s.label, "Działa");
  assert.equal(s.daysLeft, null);
});

test("nothing connected or nothing picked is not connected", () => {
  assert.equal(classifyConnection({ ...base, connected: false }).kind, "not_connected");
  assert.equal(classifyConnection({ ...base, selectedCount: 0 }).kind, "not_connected");
  assert.equal(classifyConnection({ ...base, selectedCount: 0 }).label, "Niepodłączone");
});

test("an end date within the window says how many days are left", () => {
  const s = classifyConnection({ ...base, expiresAt: inDays(5) });
  assert.equal(s.kind, "expiring");
  assert.equal(s.label, "Wygasa za 5 dni");
  assert.equal(classifyConnection({ ...base, expiresAt: inDays(1) }).label, "Wygasa za 1 dzień");
  assert.equal(classifyConnection({ ...base, expiresAt: inDays(EXPIRING_SOON_DAYS + 1) }).kind, "ok");
});

test("an end date already passed needs renewal", () => {
  assert.equal(classifyConnection({ ...base, expiresAt: inDays(-2) }).kind, "needs_renewal");
});

test("a dead token or lost access needs renewal, even with an end date coming up", () => {
  assert.equal(
    classifyConnection({ ...base, failing: true, tokenExpired: true, expiresAt: inDays(3) }).kind,
    "needs_renewal"
  );
  const lost = classifyConnection({ ...base, lostAccess: 1 });
  assert.equal(lost.kind, "needs_renewal");
  assert.equal(lost.label, "Wymaga odnowienia");
});

test("a failure that is not about the token is a delay, not a renewal", () => {
  const s = classifyConnection({ ...base, failing: true });
  assert.equal(s.kind, "delayed");
  assert.equal(s.label, "Dane się opóźniają");
});

test("an end date coming up outranks a delay", () => {
  assert.equal(classifyConnection({ ...base, failing: true, expiresAt: inDays(4) }).kind, "expiring");
});

test("saved again after the failure: working and catching up", () => {
  const s = classifyConnection({ ...base, failing: true, tokenExpired: true, reconnected: true });
  assert.equal(s.kind, "ok");
  assert.equal(s.catchingUp, true);
});

test("Polish day counts", () => {
  assert.equal(plDays(1), "1 dzień");
  assert.equal(plDays(2), "2 dni");
  assert.equal(plDays(5), "5 dni");
});

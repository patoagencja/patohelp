import { test } from "node:test";
import assert from "node:assert/strict";

import {
  agencyTokenCandidates,
  attachRefusalMessage,
  checkThrottle,
  classifyCheck,
  ga4PropertyNames,
  mergeAdAccounts,
  mergeGa4Properties,
  planAttach,
  selectedAdAccounts,
  usesIdentity,
  type VisibleAsset,
} from "./attach.ts";

const k = (id: string) => id.toLowerCase().replace(/^act_/, "").replace(/-/g, "");
const visibleOf = (assets: VisibleAsset[]) => new Map(assets.map((a) => [k(a.id), a]));

const META = visibleOf([
  { id: "act_111", name: "DRE Drzwi", currency: "PLN" },
  { id: "act_222", name: "DRE 2025", currency: "PLN" },
  { id: "act_999", name: "Inny klient", currency: "PLN" },
]);

test("a client can add an account the agency identity reads and nobody else syncs", () => {
  const plan = planAttach({
    viewer: "client",
    picks: ["act_222"],
    selected: ["act_111"],
    visible: META,
    takenElsewhere: new Set([k("act_999")]),
    identityChanges: false,
  });
  assert.deepEqual(plan, { ok: true, add: [META.get("222")], switchIdentity: false });
});

test("a client cannot attach another client's account", () => {
  const plan = planAttach({
    viewer: "client",
    picks: ["act_999"],
    selected: [],
    visible: META,
    takenElsewhere: new Set([k("act_999")]),
    identityChanges: false,
  });
  assert.deepEqual(plan, { ok: false, reason: "taken", ids: ["act_999"] });
});

test("the agency may attach an account another client already syncs", () => {
  const plan = planAttach({
    viewer: "agency",
    picks: ["act_999"],
    selected: [],
    visible: META,
    takenElsewhere: new Set([k("act_999")]),
    identityChanges: false,
  });
  assert.equal(plan.ok, true);
});

test("nobody can attach what the agency identity does not read", () => {
  for (const viewer of ["client", "agency"] as const) {
    const plan = planAttach({
      viewer,
      picks: ["act_111", "act_404"],
      selected: [],
      visible: META,
      takenElsewhere: new Set(),
      identityChanges: false,
    });
    assert.deepEqual(plan, { ok: false, reason: "not_visible", ids: ["act_404"] });
  }
});

test("switching to the agency identity needs every selected account readable", () => {
  const blocked = planAttach({
    viewer: "client",
    picks: [],
    selected: ["act_111", "act_333"],
    visible: META,
    takenElsewhere: new Set(),
    identityChanges: true,
  });
  assert.deepEqual(blocked, { ok: false, reason: "selected_not_visible", ids: ["act_333"] });

  const allowed = planAttach({
    viewer: "client",
    picks: [],
    selected: ["111", "act_222"],
    visible: META,
    takenElsewhere: new Set(),
    identityChanges: true,
  });
  assert.deepEqual(allowed, { ok: true, add: [], switchIdentity: true });
});

test("GA4's strict rule refuses another client's property even for the agency", () => {
  const plan = planAttach({
    viewer: "agency",
    picks: ["act_999"],
    selected: [],
    visible: META,
    takenElsewhere: new Set([k("act_999")]),
    identityChanges: false,
    strictTaken: true,
  });
  assert.deepEqual(plan, { ok: false, reason: "taken", ids: ["act_999"] });
});

test("no save ever stores an integration with nothing selected", () => {
  // A brand-new connection with nothing picked.
  assert.deepEqual(
    planAttach({
      viewer: "client",
      picks: [],
      selected: [],
      visible: META,
      takenElsewhere: new Set(),
      identityChanges: true,
    }),
    { ok: false, reason: "nothing", ids: [] }
  );
  // A new connection with a pick is fine.
  assert.equal(
    planAttach({
      viewer: "client",
      picks: ["act_111"],
      selected: [],
      visible: META,
      takenElsewhere: new Set(),
      identityChanges: true,
    }).ok,
    true
  );
});

test("re-picking what is already selected changes nothing", () => {
  const plan = planAttach({
    viewer: "client",
    picks: ["act_111", "111"],
    selected: ["act_111"],
    visible: META,
    takenElsewhere: new Set([k("act_111")]),
    identityChanges: false,
  });
  assert.deepEqual(plan, { ok: false, reason: "nothing", ids: [] });
});

test("an account the client already syncs is not refused for being shared with another client", () => {
  const plan = planAttach({
    viewer: "client",
    picks: ["act_111", "act_222"],
    selected: ["act_111"],
    visible: META,
    takenElsewhere: new Set([k("act_111")]),
    identityChanges: false,
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.ok && plan.add.map((a) => a.id), ["act_222"]);
});

test("merging keeps every stored entry and its flags, ticks and appends the added ones", () => {
  const previous = [
    { id: "123-456-7890", name: "DRE", selected: true, video_only: true },
    { id: "5550001111", name: "Stare", selected: false },
    { id: "7770001111", name: "Bez dostępu", selected: true, unlisted: true },
  ];
  const visible = visibleOf([
    { id: "1234567890", name: "DRE", loginCustomerId: "9998887777" },
    { id: "5550001111", name: "Stare", loginCustomerId: "9998887777" },
    { id: "7770001111", name: "Bez dostępu", loginCustomerId: "9998887777" },
    { id: "4440001111", name: "DRE 2025", currency: "PLN", timezone: "Europe/Warsaw", loginCustomerId: "9998887777" },
  ]);
  const merged = mergeAdAccounts(
    previous,
    [visible.get("5550001111")!, visible.get("4440001111")!],
    visible,
    "google_ads"
  );
  assert.deepEqual(merged, [
    { id: "123-456-7890", name: "DRE", selected: true, video_only: true, login_customer_id: "9998887777" },
    { id: "5550001111", name: "Stare", selected: true, was_selected: true, login_customer_id: "9998887777" },
    { id: "7770001111", name: "Bez dostępu", selected: true, login_customer_id: "9998887777" },
    {
      id: "4440001111",
      name: "DRE 2025",
      currency: "PLN",
      timezone: "Europe/Warsaw",
      login_customer_id: "9998887777",
      selected: true,
      was_selected: true,
    },
  ]);
  // The input is not mutated.
  assert.equal((previous[2] as Record<string, unknown>).unlisted, true);
});

test("Meta merge appends new accounts without Google fields", () => {
  const merged = mergeAdAccounts([], [META.get("222")!], META, "meta_ads");
  assert.deepEqual(merged, [{ id: "act_222", name: "DRE 2025", currency: "PLN", selected: true, was_selected: true }]);
});

test("GA4 merge keeps the first property first and stores only selected names", () => {
  const previous = {
    propertyId: "111111",
    properties: [
      { propertyId: "111111", displayName: "dre.pl", accountName: "DRE" },
      { propertyId: "222222", displayName: "Inna firma", accountName: "Ktoś" },
    ],
  };
  const visible = visibleOf([
    { id: "111111", name: "dre.pl", group: "DRE" },
    { id: "333333", name: "dre.de", group: "DRE" },
  ]);
  const merged = mergeGa4Properties(previous, ["111111"], [visible.get("333333")!], visible);
  assert.deepEqual(merged, {
    propertyId: "111111",
    propertyIds: ["111111", "333333"],
    properties: [
      { propertyId: "111111", displayName: "dre.pl", accountName: "DRE" },
      { propertyId: "333333", displayName: "dre.de", accountName: "DRE" },
    ],
  });
});

test("GA4 merge of a single property has no propertyIds and a fallback name", () => {
  const merged = mergeGa4Properties(null, [], [{ id: "444444", name: null }], new Map());
  assert.deepEqual(merged, {
    propertyId: "444444",
    properties: [{ propertyId: "444444", displayName: "Usługa 444444", accountName: "" }],
  });
});

test("selected accounts and stored GA4 names are read defensively", () => {
  assert.deepEqual(
    selectedAdAccounts([{ id: "act_1", name: "A", selected: true }, { id: "act_2", selected: false }, null, { selected: true }]),
    [{ id: "act_1", name: "A" }]
  );
  assert.deepEqual(selectedAdAccounts({}), []);
  assert.deepEqual([...ga4PropertyNames({ properties: [{ propertyId: "1", displayName: "x" }, {}] })], [["1", "x"]]);
});

test("whether stored credentials already are the agency identity", () => {
  assert.equal(usesIdentity("meta_ads", { access_token: "T" }, { access_token: "T" }), true);
  assert.equal(usesIdentity("meta_ads", { access_token: "T" }, { access_token: "U" }), false);
  assert.equal(usesIdentity("google_ads", { refresh_token: "R" }, { refresh_token: "R" }), true);
  assert.equal(usesIdentity("google_ads", { refresh_token: "" }, { refresh_token: "" }), false);
  assert.equal(usesIdentity("ga4", { mode: "service_account" }, null), true);
  assert.equal(usesIdentity("ga4", { refresh_token: "R" }, null), false);
  assert.equal(usesIdentity("meta_ads", null, { access_token: "T" }), false);
});

test("Google Ads through the service account: one shared identity, no token to compare", () => {
  const sa = { mode: "service_account", client_email: "ads@example.iam.gserviceaccount.com" };
  assert.equal(usesIdentity("google_ads", { mode: "service_account" }, sa), true);
  // A refresh-token integration moves to the service account on save.
  assert.equal(usesIdentity("google_ads", { refresh_token: "R" }, sa), false);
  // Without the service account key the agency token is the identity again:
  // a stored service-account blob (unusable then) is not it.
  assert.equal(usesIdentity("google_ads", { mode: "service_account" }, { refresh_token: "R" }), false);
  assert.equal(usesIdentity("google_ads", { mode: "service_account" }, null), false);
});

test("fallback identity candidates: Meta system users newest first, Google by consent date, distinct", () => {
  const rows = [
    { provider: "meta_ads", credentials: { access_token: "personal", expires_at: "2027-01-01" }, updatedAt: "2026-12-29" },
    { provider: "meta_ads", credentials: { access_token: "old-su", kind: "system_user" }, updatedAt: "2026-10-01" },
    { provider: "meta_ads", credentials: { access_token: "new-su", kind: "system_user" }, updatedAt: "2026-12-01" },
    { provider: "meta_ads", credentials: { access_token: "new-su", kind: "system_user" }, updatedAt: "2026-11-01" },
    { provider: "google_ads", credentials: { refresh_token: "g1", granted_at: "2026-09-01" }, updatedAt: "2026-12-20" },
    { provider: "google_ads", credentials: { refresh_token: "g2", granted_at: "2026-12-01" }, updatedAt: "2026-12-01" },
    { provider: "google_ads", credentials: null, updatedAt: "2026-12-25" },
  ];
  assert.deepEqual(
    agencyTokenCandidates(rows, "meta_ads").map((c) => c.access_token),
    ["new-su", "old-su"]
  );
  assert.deepEqual(
    agencyTokenCandidates(rows, "google_ads").map((c) => c.refresh_token),
    ["g2", "g1"]
  );
  assert.equal(agencyTokenCandidates(rows, "google_ads", 1).length, 1);
});

test("a client's check shows only their own accounts and the ids they typed", () => {
  const checked = classifyCheck({
    viewer: "client",
    typed: ["act_222", "act_999", "act_404"],
    selected: [{ id: "act_111", name: "DRE (stara nazwa)" }, { id: "act_333", name: "Zabrane" }],
    visible: META,
    listAll: true, // ignored for a client
    takenBy: new Map([[k("act_999"), "Inny klient sp. z o.o."]]),
    unassigned: new Map([[k("act_333"), "Zabrane"]]),
  });
  assert.deepEqual(checked, [
    { id: "act_111", name: "DRE Drzwi", state: "selected_ok", status: null },
    { id: "act_333", name: "Zabrane", state: "selected_missing", unassigned: true },
    { id: "act_222", name: "DRE 2025", state: "available", status: null },
    { id: "act_404", name: null, state: "not_visible" },
    // Another client's account reads exactly like one not shared with us.
    { id: "act_999", name: null, state: "not_visible" },
  ]);
});

test("the agency's check lists everything the identity reads, who syncs it, and unassigned shares", () => {
  const checked = classifyCheck({
    viewer: "agency",
    typed: [],
    selected: [{ id: "act_111", name: "DRE" }],
    visible: META,
    listAll: true,
    takenBy: new Map([[k("act_999"), "Inny klient"]]),
    unassigned: new Map([["555", "Nowy klient - konto"]]),
  });
  assert.deepEqual(
    checked.map((c) => [c.id, c.state, c.takenBy ?? null]),
    [
      ["act_111", "selected_ok", null],
      ["act_222", "available", null],
      ["act_999", "taken", "Inny klient"],
      ["act_555", "unassigned", null],
    ]
  );
  assert.equal(checked.find((c) => c.id === "act_555")?.name, "Nowy klient - konto");
});

test("a typed id that is shared but unassigned is named only for the agency", () => {
  const input = {
    typed: ["act_555"],
    selected: [],
    visible: META,
    listAll: false,
    takenBy: new Map<string, string>(),
    unassigned: new Map([["555", "Konto X"]]),
  };
  assert.deepEqual(classifyCheck({ ...input, viewer: "client" }), [{ id: "act_555", name: null, state: "unassigned" }]);
  assert.deepEqual(classifyCheck({ ...input, viewer: "agency" }), [{ id: "act_555", name: "Konto X", state: "unassigned" }]);
});

test("refusal messages never tell a client that an id belongs to someone else", () => {
  const label = (id: string) => id;
  const taken = attachRefusalMessage({ reason: "taken", ids: ["act_999"] }, { viewer: "client", provider: "meta_ads", label });
  const invisible = attachRefusalMessage({ reason: "not_visible", ids: ["act_999"] }, { viewer: "client", provider: "meta_ads", label });
  assert.equal(taken, invisible);
  assert.match(taken, /act_999/);
  assert.doesNotMatch(taken, /innego klienta/);
  assert.match(
    attachRefusalMessage({ reason: "taken", ids: ["act_999"] }, { viewer: "agency", provider: "meta_ads", label }),
    /innego klienta/
  );
  assert.match(
    attachRefusalMessage({ reason: "selected_not_visible", ids: ["1234567890"] }, { viewer: "client", provider: "google_ads", label: () => "123-456-7890" }),
    /Brakuje: 123-456-7890/
  );
});

test("the check throttle allows a burst, then waits", () => {
  const limit = { windowMs: 60_000, max: 3, minGapMs: 1_000 };
  let stamps: string[] = [];
  let now = 1_000_000;
  for (let i = 0; i < 3; i += 1) {
    const r = checkThrottle(stamps, now, limit);
    assert.equal(r.allowed, true);
    stamps = r.stamps;
    now += 2_000;
  }
  const blocked = checkThrottle(stamps, now, limit);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMs, 1_000_000 + 60_000 - now);
  // Too soon after the last one, even with room in the window.
  const tooSoon = checkThrottle([new Date(now - 500).toISOString()], now, limit);
  assert.equal(tooSoon.allowed, false);
  assert.equal(tooSoon.retryAfterMs, 500);
  // Old stamps fall out of the window; junk is ignored.
  assert.equal(checkThrottle([new Date(now - 120_000).toISOString(), "junk", 5], now, limit).allowed, true);
});

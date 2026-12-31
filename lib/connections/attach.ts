// Rules for adding accounts to a client through the agency's permanent
// identities (Meta Business Manager system user, the agency Google account
// behind the MCC, the GA4 service account). Every client shares those
// identities, so they see EVERY client's accounts: these rules decide what a
// viewer may see and attach, and how the stored selection changes.
// Import-free (unit tests run it under Node type stripping; type imports are
// erased there).

import type { ConnectionProvider } from "./ids";

export type Viewer = "agency" | "client";

/** One account / property our identity can read. */
export interface VisibleAsset {
  /** Canonical id: "act_123" (Meta), "1234567890" (Google), "312345678" (GA4). */
  id: string;
  name: string | null;
  currency?: string | null;
  timezone?: string | null;
  /** Google: the manager (MCC) to log in as. */
  loginCustomerId?: string | null;
  /** Owner / account group shown next to the name (GA4 account, Meta business). */
  group?: string | null;
  /** Platform status when it is not plain "active" (closed, cancelled...). */
  status?: string | null;
}

const key = (id: unknown) =>
  String(id ?? "")
    .trim()
    .toLowerCase()
    .replace(/^act_/, "")
    .replace(/-/g, "");

type AccountRow = Record<string, unknown>;

const asRows = (accountIds: unknown): AccountRow[] =>
  Array.isArray(accountIds) ? (accountIds as unknown[]).filter((a): a is AccountRow => !!a && typeof a === "object") : [];

/** The ad accounts a client syncs now (selected === true), with their stored names. */
export function selectedAdAccounts(accountIds: unknown): Array<{ id: string; name: string | null }> {
  return asRows(accountIds)
    .filter((a) => a.selected === true && a.id != null && String(a.id) !== "")
    .map((a) => ({ id: String(a.id), name: typeof a.name === "string" && a.name ? a.name : null }));
}

/** Stored GA4 property names by id (account_ids.properties). */
export function ga4PropertyNames(accountIds: unknown): Map<string, string> {
  const props = (accountIds as { properties?: unknown } | null)?.properties;
  const out = new Map<string, string>();
  if (!Array.isArray(props)) return out;
  for (const p of props as Array<{ propertyId?: unknown; displayName?: unknown } | null>) {
    if (typeof p?.propertyId === "string" && typeof p.displayName === "string" && p.displayName) {
      out.set(p.propertyId, p.displayName);
    }
  }
  return out;
}

export type AttachRefusal = "nothing" | "not_visible" | "taken" | "selected_not_visible";

export type AttachPlan =
  | {
      ok: true;
      /** Newly picked assets (not selected before). */
      add: VisibleAsset[];
      /** The stored credentials become the agency identity. */
      switchIdentity: boolean;
    }
  | { ok: false; reason: AttachRefusal; ids: string[] };

/**
 * What a save may do. Add-only: nothing is ever deselected here (removing
 * an account purges its data - that stays in the agency's Ustawienia).
 *
 * - Every pick must be readable by the agency identity right now.
 * - A client may not pick an asset another client already syncs; the
 *   agency may (a parent brand sharing an account is its call) - except
 *   with `strictTaken` (GA4: one property belongs to one client, as the
 *   service-account flow in Ustawienia has always required).
 * - Switching a connection to the agency identity must not break what it
 *   syncs today: every currently selected asset has to be readable by the
 *   identity first (a client with 46 accounts, 40 of them shared with us,
 *   would otherwise lose 6 without a word).
 * - A save that would leave nothing selected is refused: no empty
 *   integration is ever stored.
 */
export function planAttach(input: {
  viewer: Viewer;
  picks: string[];
  selected: string[];
  visible: ReadonlyMap<string, VisibleAsset>;
  takenElsewhere: ReadonlySet<string>;
  identityChanges: boolean;
  strictTaken?: boolean;
}): AttachPlan {
  const selectedKeys = new Set(input.selected.map(key));
  const seen = new Set<string>();
  const picks = input.picks.filter((id) => {
    const k = key(id);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const invisible = picks.filter((id) => !input.visible.has(key(id)));
  if (invisible.length) return { ok: false, reason: "not_visible", ids: invisible };

  const newPicks = picks.filter((id) => !selectedKeys.has(key(id)));
  if (input.viewer === "client" || input.strictTaken) {
    const taken = newPicks.filter((id) => input.takenElsewhere.has(key(id)));
    if (taken.length) return { ok: false, reason: "taken", ids: taken };
  }

  if (input.identityChanges) {
    const unreadable = input.selected.filter((id) => !input.visible.has(key(id)));
    if (unreadable.length) return { ok: false, reason: "selected_not_visible", ids: unreadable };
  }

  const add = newPicks.map((id) => input.visible.get(key(id))!).filter(Boolean);
  if (!add.length && (!input.identityChanges || selectedKeys.size === 0)) {
    return { ok: false, reason: "nothing", ids: [] };
  }
  return { ok: true, add, switchIdentity: input.identityChanges };
}

/**
 * Ad accounts after an add: every stored entry is kept with its flags
 * (video_only, was_selected...), the added ones are ticked (and appended
 * when new). Entries the identity reads lose the "unlisted" mark; Google
 * entries take the manager login the identity reaches them through.
 */
export function mergeAdAccounts(
  previous: unknown,
  add: VisibleAsset[],
  visible: ReadonlyMap<string, VisibleAsset>,
  provider: "meta_ads" | "google_ads"
): AccountRow[] {
  const addKeys = new Set(add.map((a) => key(a.id)));
  const rows = asRows(previous);
  const known = new Set<string>();
  const merged = rows.map((row) => {
    const k = key(row.id);
    known.add(k);
    const next: AccountRow = { ...row };
    if (addKeys.has(k)) {
      next.selected = true;
      next.was_selected = true;
    }
    const seenNow = visible.get(k);
    if (next.selected === true && seenNow) {
      delete next.unlisted;
      if (!next.name && seenNow.name) next.name = seenNow.name;
      if (provider === "google_ads" && seenNow.loginCustomerId) next.login_customer_id = seenNow.loginCustomerId;
    }
    return next;
  });
  for (const a of add) {
    if (known.has(key(a.id))) continue;
    merged.push({
      id: a.id,
      name: a.name ?? a.id,
      ...(a.currency ? { currency: a.currency } : {}),
      ...(provider === "google_ads" && a.timezone ? { timezone: a.timezone } : {}),
      ...(provider === "google_ads" && a.loginCustomerId ? { login_customer_id: a.loginCustomerId } : {}),
      selected: true,
      was_selected: true,
    });
  }
  return merged;
}

export interface Ga4AccountIds {
  propertyId: string | null;
  propertyIds?: string[];
  properties: Array<{ propertyId: string; displayName: string; accountName: string }>;
}

/**
 * GA4 after an add: the kept properties first (the first one stays
 * `propertyId`, which single-property readers use), then the added ones.
 * `properties` keeps ONLY the selected ones: a list read through the agency
 * identity names every client's property and must not be stored here.
 */
export function mergeGa4Properties(
  previous: unknown,
  keep: string[],
  add: VisibleAsset[],
  visible: ReadonlyMap<string, VisibleAsset>
): Ga4AccountIds {
  const stored = ga4PropertyNames(previous);
  const storedAccounts = new Map<string, string>();
  const props = (previous as { properties?: unknown } | null)?.properties;
  if (Array.isArray(props)) {
    for (const p of props as Array<{ propertyId?: unknown; accountName?: unknown } | null>) {
      if (typeof p?.propertyId === "string" && typeof p.accountName === "string") {
        storedAccounts.set(p.propertyId, p.accountName);
      }
    }
  }
  const ids: string[] = [];
  for (const id of [...keep, ...add.map((a) => a.id)]) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  const properties = ids.map((id) => {
    const seen = visible.get(key(id));
    return {
      propertyId: id,
      displayName: seen?.name ?? stored.get(id) ?? `Usługa ${id}`,
      accountName: seen?.group ?? storedAccounts.get(id) ?? "",
    };
  });
  return {
    propertyId: ids[0] ?? null,
    ...(ids.length > 1 ? { propertyIds: ids } : {}),
    properties,
  };
}

/** Whether stored credentials already are the agency identity. */
export function usesIdentity(
  provider: ConnectionProvider,
  stored: Record<string, unknown> | null,
  agency: Record<string, unknown> | null
): boolean {
  if (!stored) return false;
  if (provider === "ga4") return stored.mode === "service_account";
  // Google Ads through the agency service account: one shared identity, no
  // token to compare.
  if (provider === "google_ads" && agency?.mode === "service_account") return stored.mode === "service_account";
  if (!agency) return false;
  const field = provider === "meta_ads" ? "access_token" : "refresh_token";
  return typeof stored[field] === "string" && stored[field] !== "" && stored[field] === agency[field];
}

export interface IdentityRow {
  provider: string;
  credentials: Record<string, unknown> | null;
  updatedAt: string | null;
}

/**
 * Without the agency_credentials table (migration 0049 not run yet), the
 * agency identity is found among stored integrations: Meta system user
 * tokens (only the agency pastes those) newest first; Google refresh tokens
 * newest consent first (the caller confirms which one reaches the MCC).
 */
export function agencyTokenCandidates(
  rows: IdentityRow[],
  provider: "meta_ads" | "google_ads",
  max = 3
): Array<Record<string, unknown>> {
  const field = provider === "meta_ads" ? "access_token" : "refresh_token";
  const stamp = (r: IdentityRow) => {
    const granted = provider === "google_ads" ? r.credentials?.granted_at : null;
    const t = Date.parse(typeof granted === "string" ? granted : r.updatedAt ?? "");
    return Number.isFinite(t) ? t : 0;
  };
  const usable = rows
    .filter((r) => r.provider === provider && r.credentials)
    .filter((r) => typeof r.credentials![field] === "string" && r.credentials![field] !== "")
    .filter((r) => provider !== "meta_ads" || r.credentials!.kind === "system_user")
    .sort((a, b) => stamp(b) - stamp(a));
  const out: Array<Record<string, unknown>> = [];
  const tokens = new Set<string>();
  for (const r of usable) {
    const token = r.credentials![field] as string;
    if (tokens.has(token)) continue;
    tokens.add(token);
    out.push(r.credentials!);
    if (out.length >= max) break;
  }
  return out;
}

export type CheckedState =
  /** In the panel, and the agency identity reads it. */
  | "selected_ok"
  /** In the panel, but the agency identity does not read it. */
  | "selected_missing"
  /** Can be added now. */
  | "available"
  /** Agency view only: another client already syncs it. */
  | "taken"
  /** Meta: shared with our business, not yet assigned to the system user. */
  | "unassigned"
  /** Typed, but cannot be added (not shared with us - or, for a client, not theirs to add). */
  | "not_visible";

export interface CheckedAsset {
  id: string;
  name: string | null;
  state: CheckedState;
  /** Agency view only: the other client syncing it. */
  takenBy?: string | null;
  /** selected_missing: still shared with our business, only unassigned (Meta). */
  unassigned?: boolean;
  status?: string | null;
}

const ORDER: Record<CheckedState, number> = {
  selected_ok: 0,
  selected_missing: 1,
  available: 2,
  taken: 3,
  unassigned: 4,
  not_visible: 5,
};

/**
 * The "Sprawdź" answer. A client sees only what is theirs: the assets in
 * their panel and the ids they typed themselves - never the identity's list,
 * which holds every client's accounts. Whether a typed id belongs to another
 * client reads exactly like "not shared with us", so the answer cannot be
 * used to learn about other clients. The agency sees everything the
 * identity reads, with who already syncs it.
 */
export function classifyCheck(input: {
  viewer: Viewer;
  typed: string[];
  selected: Array<{ id: string; name: string | null }>;
  visible: ReadonlyMap<string, VisibleAsset>;
  /** Agency listing: every readable asset is a candidate. */
  listAll: boolean;
  takenBy: ReadonlyMap<string, string>;
  /** Meta: keys shared with our business but not assigned to the system user; null = unknown. */
  unassigned: ReadonlyMap<string, string | null> | null;
}): CheckedAsset[] {
  const out: CheckedAsset[] = [];
  const done = new Set<string>();
  const agency = input.viewer === "agency";

  for (const s of input.selected) {
    const k = key(s.id);
    if (!k || done.has(k)) continue;
    done.add(k);
    const seen = input.visible.get(k);
    out.push(
      seen
        ? { id: seen.id, name: seen.name ?? s.name, state: "selected_ok", status: seen.status ?? null }
        : { id: s.id, name: s.name, state: "selected_missing", unassigned: input.unassigned?.has(k) ?? false }
    );
  }

  const candidates = agency && input.listAll ? [...input.visible.values()].map((v) => v.id) : [];
  for (const id of [...input.typed, ...candidates]) {
    const k = key(id);
    if (!k || done.has(k)) continue;
    done.add(k);
    const seen = input.visible.get(k);
    if (seen) {
      const other = input.takenBy.get(k);
      if (other && !agency) {
        out.push({ id, name: null, state: "not_visible" });
      } else if (other) {
        out.push({ id: seen.id, name: seen.name, state: "taken", takenBy: other, status: seen.status ?? null });
      } else {
        out.push({ id: seen.id, name: seen.name, state: "available", status: seen.status ?? null });
      }
      continue;
    }
    if (input.unassigned?.has(k)) {
      out.push({ id, name: agency ? input.unassigned.get(k) ?? null : null, state: "unassigned" });
    } else {
      out.push({ id, name: null, state: "not_visible" });
    }
  }

  // The agency also learns about accounts clients shared that nobody
  // assigned to the system user yet.
  if (agency && input.listAll && input.unassigned) {
    for (const [k, name] of input.unassigned) {
      if (done.has(k)) continue;
      done.add(k);
      out.push({ id: `act_${k}`, name, state: "unassigned" });
    }
  }

  return out.sort(
    (a, b) => ORDER[a.state] - ORDER[b.state] || (a.name ?? a.id).localeCompare(b.name ?? b.id, "pl")
  );
}

/** Polish noun phrase for an asset of the provider, in the genitive ("do konta ..."). */
const NOUN_GEN: Record<ConnectionProvider, string> = {
  meta_ads: "konta reklamowego",
  google_ads: "konta Google Ads",
  ga4: "usługi GA4",
};

/** Why a save was refused, in Polish, naming the assets. */
export function attachRefusalMessage(
  refusal: { reason: AttachRefusal; ids: string[] },
  opts: { viewer: Viewer; provider: ConnectionProvider; label: (id: string) => string }
): string {
  const list = refusal.ids.map(opts.label).join(", ");
  const client = opts.viewer === "client";
  switch (refusal.reason) {
    case "nothing":
      return "Nic do zapisania - zaznacz konto, które chcesz dodać.";
    case "not_visible":
    case "taken":
      // A client never learns that an id belongs to someone else.
      return client
        ? `Nie możemy dodać ${NOUN_GEN[opts.provider]}: ${list}. Sprawdźcie, czy dostęp jest dodany (kroki powyżej) i czy ID się zgadza. Jeśli tak, a to nadal nie działa - napiszcie do agencji.`
        : refusal.reason === "taken"
          ? `Już podpięte u innego klienta: ${list}.`
          : `Konto agencji nie ma dostępu do ${NOUN_GEN[opts.provider]}: ${list}.`;
    case "selected_not_visible":
      return client
        ? `Najpierw dodajcie dostęp do kont, które już są w panelu - bez tego część danych przestałaby się pobierać. Brakuje: ${list}.`
        : `Konto agencji nie widzi jeszcze wszystkich kont tego klienta - przełączenie urwałoby ich dane. Brakuje: ${list}.`;
  }
}

/** "Sprawdź" / "Zapisz" use the agency identity's shared API limits: a small per-client budget. */
export const CHECK_LIMIT = { windowMs: 10 * 60_000, max: 12, minGapMs: 2_000 } as const;

export function checkThrottle(
  stamps: unknown,
  now: number,
  limit: { windowMs: number; max: number; minGapMs: number } = CHECK_LIMIT
): { allowed: boolean; stamps: string[]; retryAfterMs: number } {
  const recent = (Array.isArray(stamps) ? stamps : [])
    .map((s) => (typeof s === "string" ? Date.parse(s) : NaN))
    .filter((t) => Number.isFinite(t) && t <= now && now - t < limit.windowMs)
    .sort((a, b) => a - b);
  const last = recent[recent.length - 1];
  if (last !== undefined && now - last < limit.minGapMs) {
    return { allowed: false, stamps: recent.map((t) => new Date(t).toISOString()), retryAfterMs: limit.minGapMs - (now - last) };
  }
  if (recent.length >= limit.max) {
    return {
      allowed: false,
      stamps: recent.map((t) => new Date(t).toISOString()),
      retryAfterMs: recent[0] + limit.windowMs - now,
    };
  }
  return { allowed: true, stamps: [...recent, now].map((t) => new Date(t).toISOString()), retryAfterMs: 0 };
}

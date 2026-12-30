// The one-word state of a connection on the client's Połączenia page, in
// plain Polish. Import-free (unit tests run it under Node type stripping).

export type ConnectionStatusKind =
  /** Data arrives through a working connection. */
  | "ok"
  /** A token with an end date (an agency person's own Meta login) ends soon. */
  | "expiring"
  /** Data arrives late or not at all for a reason nobody on the client's side can fix. */
  | "delayed"
  /** Token dead or an account no longer shared with us: someone must act. */
  | "needs_renewal"
  /** No integration, or nothing picked to sync. */
  | "not_connected";

export interface ConnectionStatusInput {
  connected: boolean;
  /** Accounts / properties picked to sync. */
  selectedCount: number;
  /** Token end date (ISO); null when it has none (system user, service account). */
  expiresAt: string | null;
  /** The newest sync failed in a way that counts (lib/dashboard/integration-health). */
  failing: boolean;
  /** ...because the token itself is expired or revoked. */
  tokenExpired: boolean;
  /** Credentials were saved after that failure: the next sync catches up. */
  reconnected: boolean;
  /** Picked accounts our agency identity has confirmedly lost access to. */
  lostAccess: number;
  now: number;
}

export interface ConnectionStatus {
  kind: ConnectionStatusKind;
  /** Whole days until the token ends, when it has an end date. */
  daysLeft: number | null;
  /** Just reconnected: the missing days are being filled. */
  catchingUp: boolean;
  label: string;
}

/** Client-facing warning window for a token with an end date. */
export const EXPIRING_SOON_DAYS = 7;

const DAY_MS = 86_400_000;

/** Whole days until `iso` (rounded up, like the agency's expiry warnings); null without a date. */
export function daysUntil(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - now) / DAY_MS);
}

/** "1 dzień", "5 dni". */
export function plDays(n: number): string {
  return `${n} ${n === 1 ? "dzień" : "dni"}`;
}

export function statusLabel(kind: ConnectionStatusKind, daysLeft: number | null): string {
  switch (kind) {
    case "ok":
      return "Działa";
    case "expiring":
      return `Wygasa za ${plDays(Math.max(1, daysLeft ?? 1))}`;
    case "delayed":
      return "Dane się opóźniają";
    case "needs_renewal":
      return "Wymaga odnowienia";
    case "not_connected":
      return "Niepodłączone";
  }
}

/**
 * Order of precedence: nothing to sync > someone must act (dead token, lost
 * access, an end date already passed) > an end date coming up > data late
 * for other reasons > fine. An end date that is coming up outranks a delay:
 * it is the thing the reader can do something about.
 */
export function classifyConnection(input: ConnectionStatusInput): ConnectionStatus {
  const daysLeft = daysUntil(input.expiresAt, input.now);
  const build = (kind: ConnectionStatusKind, catchingUp = false): ConnectionStatus => ({
    kind,
    daysLeft,
    catchingUp,
    label: statusLabel(kind, daysLeft),
  });

  if (!input.connected || input.selectedCount <= 0) return build("not_connected");
  if (input.lostAccess > 0) return build("needs_renewal");
  const currentFailure = !input.reconnected && (input.failing || input.tokenExpired);
  if (currentFailure && input.tokenExpired) return build("needs_renewal");
  if (daysLeft !== null && daysLeft <= 0 && !input.reconnected) return build("needs_renewal");
  if (daysLeft !== null && daysLeft > 0 && daysLeft <= EXPIRING_SOON_DAYS) return build("expiring");
  if (currentFailure) return build("delayed");
  return build("ok", input.reconnected);
}

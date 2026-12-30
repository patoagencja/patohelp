// Account / property ids as people type or paste them, per platform.
// Import-free on purpose: the Połączenia page, its Server Actions, the
// reminder cron and the unit tests (Node type stripping, no "@/" alias) all
// use it.

/** The three platforms a client connects by granting our agency identity access. */
export type ConnectionProvider = "meta_ads" | "google_ads" | "ga4";

export const CONNECTION_PROVIDERS: readonly ConnectionProvider[] = ["meta_ads", "google_ads", "ga4"];

export function isConnectionProvider(value: unknown): value is ConnectionProvider {
  return typeof value === "string" && (CONNECTION_PROVIDERS as readonly string[]).includes(value);
}

export const CONNECTION_LABEL: Record<ConnectionProvider, string> = {
  meta_ads: "Meta Ads",
  google_ads: "Google Ads",
  ga4: "Google Analytics 4",
};

/** "act_123", "123", " ACT_123 " -> "act_123"; anything else -> null. */
export function normalizeMetaAccountId(raw: string): string | null {
  const s = raw.trim().replace(/\s+/g, "").toLowerCase();
  const m = s.match(/^(?:act_)?(\d{5,20})$/);
  return m ? `act_${m[1]}` : null;
}

/** "123-456-7890" or "1234567890" -> "1234567890" (Google shows 10 digits). */
export function normalizeGoogleCustomerId(raw: string): string | null {
  const digits = raw.trim().replace(/[\s-]/g, "");
  return /^\d{10}$/.test(digits) ? digits : null;
}

/** "1234567890" -> "123-456-7890", the way Google Ads prints it. */
export function formatGoogleCustomerId(id: string): string {
  const d = String(id).replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : String(id);
}

/**
 * "312345678" or "properties/312345678" -> "312345678". The "G-XXXX"
 * measurement id is NOT a property id, so it is rejected.
 */
export function normalizeGa4PropertyId(raw: string): string | null {
  const s = raw.trim().replace(/^properties\//i, "");
  return /^\d{4,15}$/.test(s) ? s : null;
}

export function normalizeAssetId(provider: ConnectionProvider, raw: string): string | null {
  if (provider === "meta_ads") return normalizeMetaAccountId(raw);
  if (provider === "google_ads") return normalizeGoogleCustomerId(raw);
  return normalizeGa4PropertyId(raw);
}

/**
 * One comparable key across stored formats: Meta ids with and without
 * "act_", Google ids with and without dashes.
 */
export function assetKey(id: unknown): string {
  return String(id ?? "")
    .trim()
    .toLowerCase()
    .replace(/^act_/, "")
    .replace(/-/g, "");
}

/** How the platform itself prints the id (what the client will recognise). */
export function displayAssetId(provider: ConnectionProvider, id: string): string {
  if (provider === "google_ads") return formatGoogleCustomerId(id);
  if (provider === "meta_ads") return normalizeMetaAccountId(id) ?? id;
  return id;
}

/** At most this many ids per "Sprawdź": a typed list, not a scan. */
export const MAX_TYPED_IDS = 20;

/**
 * What a person typed or pasted, as ids: commas, semicolons and whitespace
 * separate them. Duplicates collapse; unreadable parts come back in
 * `invalid` so the message can name them.
 */
export function parseAssetIds(
  provider: ConnectionProvider,
  raw: string
): { ids: string[]; invalid: string[]; tooMany: boolean } {
  const parts = raw
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const ids: string[] = [];
  const invalid: string[] = [];
  for (const part of parts) {
    const id = normalizeAssetId(provider, part);
    if (!id) {
      if (!invalid.includes(part)) invalid.push(part);
      continue;
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return { ids: ids.slice(0, MAX_TYPED_IDS), invalid, tooMany: ids.length > MAX_TYPED_IDS };
}

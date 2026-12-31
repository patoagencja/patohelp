import type { SupabaseClient } from "@supabase/supabase-js";

import { readClientSyncStates, writeSyncState } from "@/lib/integrations/sync-state";
import { isMissingTableError } from "@/lib/shop/parse";

import { DEFAULT_SETTINGS, type NetProfitSettings, storedRates } from "./calc";
import type { MarginRule } from "./margins";

// Where "Zysk netto" keeps its settings - no migration of its own:
// - the default margin is the shop's one margin, ecom_settings.gross_margin_pct
//   (migration 0021), the same number Ustawienia → E-commerce edits and the
//   profit maths on Przegląd use, so the two never disagree;
// - VAT, payment fee and return rate, and the margins file, are small
//   per-client values in report_cache (migration 0013: RLS on, no policy =
//   service role only) under "sync:" keys through the sync-state helpers.
//   A 5000-row file is a few hundred kB of jsonb in one row.
// Callers check access first (getClientBySlug on the page, requireClientEditor
// in the Server Actions); this module only takes an authorized client id.

export const RATES_KEY = "net-profit";
export const MARGINS_KEY = "net-profit-margins";
/** Named on the page when ecom_settings is missing. */
export const ECOM_SETTINGS_MIGRATION = "0021_ecom_settings.sql";

export interface StoredMargins {
  rules: MarginRule[];
  fileName: string | null;
  uploadedAt: string;
}

export interface NetProfitConfig {
  settings: NetProfitSettings;
  /** False when ecom_settings (0021) isn't there: the default margin can't be kept. */
  marginAvailable: boolean;
  /** False when report_cache couldn't be read: rates show their defaults and saving may fail. */
  storeOk: boolean;
  /** The margins file in force; null = none. */
  margins: StoredMargins | null;
}

function parseStoredMargins(payload: unknown): StoredMargins | null {
  const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  if (!p || !Array.isArray(p.rules) || p.rules.length === 0) return null;
  const rules = (p.rules as unknown[]).filter(
    (r): r is MarginRule =>
      !!r && typeof r === "object" && ((r as MarginRule).marginPct === null || typeof (r as MarginRule).marginPct === "number")
  );
  if (!rules.length) return null;
  return {
    rules,
    fileName: typeof p.fileName === "string" ? p.fileName : null,
    uploadedAt: typeof p.uploadedAt === "string" ? p.uploadedAt : "",
  };
}

/** Everything net profit needs to know about the client, in two round trips run together. */
export async function readNetProfitConfig(admin: SupabaseClient, clientId: string): Promise<NetProfitConfig> {
  const [ecom, states] = await Promise.all([
    admin.from("ecom_settings").select("gross_margin_pct, revenue_includes_vat").eq("client_id", clientId).maybeSingle(),
    readClientSyncStates(admin, clientId, [RATES_KEY, MARGINS_KEY]),
  ]);
  const marginAvailable = !ecom.error;
  if (ecom.error && !isMissingTableError(ecom.error)) console.warn("[net-profit] margin read failed", ecom.error.message);
  const raw = ecom.data?.gross_margin_pct;
  const margin = raw === null || raw === undefined ? null : Number(raw);
  const storedPayload = states?.get(RATES_KEY);
  const rates = storedRates(storedPayload);
  // A shop whose E-commerce settings say revenue comes without VAT starts at
  // 0%, not the 23% default - otherwise Wynik would take VAT off net amounts
  // and disagree with Przegląd. A VAT set on Wynik still wins.
  const vatSet = typeof (storedPayload as { vatPct?: unknown } | undefined)?.vatPct === "number";
  if (!vatSet && ecom.data?.revenue_includes_vat === false) rates.vatPct = 0;
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      ...rates,
      marginPct: margin !== null && Number.isFinite(margin) && margin > 0 ? margin : null,
    },
    marginAvailable,
    storeOk: states !== null,
    margins: parseStoredMargins(states?.get(MARGINS_KEY)),
  };
}

export type WriteResult = { ok: true } | { ok: false; missingMigration?: string };

/** The default margin into ecom_settings (null clears it); the VAT flag there is left as it is. */
export async function writeDefaultMargin(admin: SupabaseClient, clientId: string, marginPct: number | null): Promise<WriteResult> {
  const { error } = await admin
    .from("ecom_settings")
    .upsert({ client_id: clientId, gross_margin_pct: marginPct, updated_at: new Date().toISOString() }, { onConflict: "client_id" });
  if (!error) return { ok: true };
  if (isMissingTableError(error)) return { ok: false, missingMigration: ECOM_SETTINGS_MIGRATION };
  console.error("[net-profit] margin write failed", error.message);
  return { ok: false };
}

export async function writeRates(
  admin: SupabaseClient,
  clientId: string,
  rates: Pick<NetProfitSettings, "vatPct" | "feePct" | "returnPct">,
  userId: string
): Promise<boolean> {
  return writeSyncState(admin, clientId, RATES_KEY, { ...rates, updatedAt: new Date().toISOString(), updatedBy: userId });
}

/** The margins file in force; an empty list removes it (the default margin applies everywhere). */
export async function writeMargins(
  admin: SupabaseClient,
  clientId: string,
  rules: MarginRule[],
  fileName: string | null,
  userId: string
): Promise<boolean> {
  return writeSyncState(admin, clientId, MARGINS_KEY, {
    rules,
    fileName,
    // Also the cache stamp of the per-product mix (lib/daily-net/load), so a new file shows at once.
    uploadedAt: new Date().toISOString(),
    uploadedBy: userId,
  });
}

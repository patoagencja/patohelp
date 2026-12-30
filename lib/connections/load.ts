import type { SupabaseClient } from "@supabase/supabase-js";

import { ga4PropertyNames, selectedAdAccounts } from "@/lib/connections/attach";
import { assetKey, CONNECTION_LABEL, CONNECTION_PROVIDERS, displayAssetId, type ConnectionProvider } from "@/lib/connections/ids";
import { grantValues, readIdentityPresence, storedIsAgencyIdentity } from "@/lib/connections/identities";
import { confirmedLosses, type LossCause } from "@/lib/connections/reminders";
import { readConnectionLog, readLossState } from "@/lib/connections/state";
import { classifyConnection, type ConnectionStatus } from "@/lib/connections/status";
import { getUnhealthyIntegrations } from "@/lib/dashboard/integration-health";
import { decrypt } from "@/lib/integrations/encryption";
import { selectedGa4Properties } from "@/lib/integrations/ga4-merge";

// Everything the Połączenia page shows, from Supabase only: never a Meta,
// Google or GA4 call on page load. Credentials are decrypted here to learn
// their kind and end date and never leave the server.

export interface ConnectionAsset {
  id: string;
  /** The id the way the platform prints it. */
  label: string;
  name: string | null;
  /** Our identity stopped reading it (reminder cron / last check). */
  lostSince: string | null;
  lostCause: LossCause | null;
}

export interface ConnectionCardData {
  provider: ConnectionProvider;
  label: string;
  status: ConnectionStatus;
  connected: boolean;
  selected: ConnectionAsset[];
  lastSuccessAt: string | null;
  /** Through a permanent agency identity (system user, MCC token, service account). */
  permanent: boolean;
  expiresAt: string | null;
  /** What the client pastes: our Business ID / MCC ID / service account address. */
  grantValue: string | null;
  /** The agency identity exists (token stored and env var set). */
  identityConfigured: boolean;
  /** Raw last sync error - agency view only. */
  lastError: string | null;
  /** When a client user last connected it from this page. */
  connectedByClientAt: string | null;
}

function readCreds(encrypted: unknown): Record<string, unknown> | null {
  if (typeof encrypted !== "string" || !encrypted) return null;
  try {
    return JSON.parse(decrypt(encrypted)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function lastSuccessAt(admin: SupabaseClient, clientId: string, provider: ConnectionProvider): Promise<string | null> {
  const { data } = await admin
    .from("sync_runs")
    .select("finished_at")
    .eq("client_id", clientId)
    .eq("provider", provider)
    .eq("status", "success")
    .not("finished_at", "is", null)
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.finished_at as string | null) ?? null;
}

export async function loadConnectionCards(
  admin: SupabaseClient,
  clientId: string,
  opts: { agency: boolean; now?: number }
): Promise<ConnectionCardData[]> {
  const now = opts.now ?? Date.now();
  const [{ data: rows }, health, losses, log, presence, successes] = await Promise.all([
    admin
      .from("integrations")
      .select("provider, account_ids, credentials_encrypted")
      .eq("client_id", clientId)
      .in("provider", [...CONNECTION_PROVIDERS]),
    getUnhealthyIntegrations(clientId),
    readLossState(admin, clientId),
    readConnectionLog(admin, clientId),
    readIdentityPresence(admin),
    Promise.all(CONNECTION_PROVIDERS.map((p) => lastSuccessAt(admin, clientId, p))),
  ]);
  const grant = grantValues();
  const byProvider = new Map((rows ?? []).map((r) => [String(r.provider), r]));

  return Promise.all(
    CONNECTION_PROVIDERS.map(async (provider, i): Promise<ConnectionCardData> => {
      const row = byProvider.get(provider);
      const creds = readCreds(row?.credentials_encrypted);
      const accountIds = row?.account_ids ?? null;
      const picked =
        provider === "ga4"
          ? (() => {
              const names = ga4PropertyNames(accountIds);
              return selectedGa4Properties(accountIds).map((id) => ({ id, name: names.get(id) ?? null }));
            })()
          : selectedAdAccounts(accountIds);
      // Only losses seen across checks an hour apart (as in the e-mails).
      const lost = new Map(confirmedLosses(losses[provider], now).map((l) => [l.key, l]));
      const selected = picked.map((a) => {
        const entry = lost.get(assetKey(a.id));
        return {
          id: a.id,
          label: displayAssetId(provider, a.id),
          name: a.name,
          lostSince: entry?.since ?? null,
          lostCause: entry?.cause ?? null,
        };
      });

      const h = health.find((x) => x.provider === provider) ?? null;
      const expiresAt = provider === "meta_ads" && typeof creds?.expires_at === "string" ? creds.expires_at : null;
      const permanent =
        !!row &&
        (provider === "ga4"
          ? creds?.mode === "service_account"
          : provider === "meta_ads"
            ? !!creds && creds.expires_at == null && (await storedIsAgencyIdentity(admin, provider, creds))
            : await storedIsAgencyIdentity(admin, provider, creds));

      const status = classifyConnection({
        connected: !!row,
        selectedCount: selected.length,
        expiresAt,
        failing: h?.failing ?? false,
        tokenExpired: h?.tokenExpired ?? false,
        reconnected: h?.reconnected ?? false,
        lostAccess: selected.filter((s) => s.lostSince && s.lostCause === "client").length,
        now,
      });

      const identityConfigured =
        provider === "meta_ads" ? presence.meta.configured : provider === "google_ads" ? presence.google.configured : presence.ga4.configured;
      const entry = log[provider];
      return {
        provider,
        label: CONNECTION_LABEL[provider],
        status,
        connected: !!row,
        selected,
        lastSuccessAt: successes[i],
        permanent,
        expiresAt,
        grantValue: grant[provider],
        identityConfigured,
        lastError: opts.agency ? h?.lastError ?? null : null,
        connectedByClientAt: entry?.by === "client" ? entry.at : null,
      };
    })
  );
}

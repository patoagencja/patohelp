import type { SupabaseClient } from "@supabase/supabase-js";

import {
  attachRefusalMessage,
  classifyCheck,
  ga4PropertyNames,
  mergeAdAccounts,
  mergeGa4Properties,
  planAttach,
  selectedAdAccounts,
  usesIdentity,
  type CheckedAsset,
  type Viewer,
  type VisibleAsset,
} from "@/lib/connections/attach";
import { assetKey, CONNECTION_LABEL, displayAssetId, type ConnectionProvider } from "@/lib/connections/ids";
import { clientAttachedEmail } from "@/lib/connections/reminders";
import { agencyRecipientsFor } from "@/lib/connections/remind";
import { clearRecoveredLosses, logConnection, takeCheckSlot } from "@/lib/connections/state";
import {
  IdentityMissingError,
  IdentityUnavailableError,
  readVisibility,
  type Visibility,
} from "@/lib/connections/visibility";
import { decrypt, encrypt } from "@/lib/integrations/encryption";
import { selectedGa4Properties } from "@/lib/integrations/ga4-merge";
import { sendEmail } from "@/lib/notify/send";

// "Sprawdź" and "Zapisz" on the Połączenia page, after the caller's guard
// (agency user, or a client user of exactly `clientId`). Everything a client
// may see or change is decided in lib/connections/attach.ts; this file only
// reads and writes. `clientId` always comes from the guard, never from input.

export type CheckResponse =
  | {
      ok: true;
      assets: CheckedAsset[];
      /** Saving moves the connection onto the agency identity. */
      identityChanges: boolean;
      /** ...which the listed panel accounts block (the identity can't read them). */
      switchBlockedBy: string[];
      /** Meta: the system user to assign shared accounts to (agency view). */
      identityName: string | null;
    }
  | { ok: false; error: string };

export type AttachResponse = { ok: true; added: number; switched: boolean } | { ok: false; error: string };

interface StoredIntegration {
  exists: boolean;
  accountIds: unknown;
  credentials: Record<string, unknown> | null;
  selected: Array<{ id: string; name: string | null }>;
}

async function readIntegration(
  admin: SupabaseClient,
  clientId: string,
  provider: ConnectionProvider
): Promise<StoredIntegration> {
  const { data, error } = await admin
    .from("integrations")
    .select("account_ids, credentials_encrypted")
    .eq("client_id", clientId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw new Error(error.message);
  let credentials: Record<string, unknown> | null = null;
  if (typeof data?.credentials_encrypted === "string") {
    try {
      credentials = JSON.parse(decrypt(data.credentials_encrypted)) as Record<string, unknown>;
    } catch {
      credentials = null;
    }
  }
  const accountIds = data?.account_ids ?? null;
  const selected =
    provider === "ga4"
      ? (() => {
          const names = ga4PropertyNames(accountIds);
          return selectedGa4Properties(accountIds).map((id) => ({ id, name: names.get(id) ?? null }));
        })()
      : selectedAdAccounts(accountIds);
  return { exists: !!data, accountIds, credentials, selected };
}

/**
 * Assets other clients sync (by asset key), with the client's name. Throws
 * when it can't be read: an empty answer would let a client attach another
 * client's account, so a failed read must stop the save, not pass it.
 */
async function takenElsewhere(
  admin: SupabaseClient,
  clientId: string,
  provider: ConnectionProvider
): Promise<Map<string, string>> {
  const { data, error } = await admin
    .from("integrations")
    .select("client_id, account_ids")
    .eq("provider", provider)
    .neq("client_id", clientId);
  if (error) throw new Error(error.message);
  const byKey = new Map<string, string>();
  const owners = new Map<string, string[]>();
  for (const row of data ?? []) {
    const ids =
      provider === "ga4" ? selectedGa4Properties(row.account_ids) : selectedAdAccounts(row.account_ids).map((a) => a.id);
    for (const id of ids) {
      const k = assetKey(id);
      if (!byKey.has(k)) {
        byKey.set(k, String(row.client_id));
        owners.set(String(row.client_id), [...(owners.get(String(row.client_id)) ?? []), k]);
      }
    }
  }
  if (owners.size) {
    const { data: clients } = await admin.from("clients").select("id, name").in("id", [...owners.keys()]);
    const names = new Map((clients ?? []).map((c) => [String(c.id), String(c.name)]));
    for (const [k, id] of byKey) byKey.set(k, names.get(id) ?? "inny klient");
  }
  return byKey;
}

function identityError(err: unknown, viewer: Viewer): string {
  if (err instanceof IdentityUnavailableError) {
    return viewer === "agency" && err.agencyMessage ? err.agencyMessage : err.message;
  }
  if (err instanceof IdentityMissingError) return err.message;
  console.error("[connections] unexpected failure", err instanceof Error ? err.message : "error");
  return "Nie udało się teraz sprawdzić - spróbuj ponownie za chwilę.";
}

const throttled = (ms: number) =>
  `Za dużo sprawdzeń naraz - spróbuj ponownie za ${Math.max(1, Math.ceil(ms / 1000 / 60))} min.`;

/** "Sprawdź": what the agency identity reads, as this viewer may see it. */
export async function runCheck(
  admin: SupabaseClient,
  input: { clientId: string; provider: ConnectionProvider; viewer: Viewer; typed: string[] }
): Promise<CheckResponse> {
  if (input.viewer === "client") {
    const slot = await takeCheckSlot(admin, input.clientId);
    if (!slot.allowed) return { ok: false, error: throttled(slot.retryAfterMs) };
  }
  let stored: StoredIntegration;
  try {
    stored = await readIntegration(admin, input.clientId, input.provider);
  } catch {
    return { ok: false, error: "Nie udało się odczytać połączenia - spróbuj ponownie." };
  }
  if (input.viewer === "client" && !input.typed.length && !stored.selected.length) {
    return { ok: false, error: "Wpiszcie ID konta, do którego dodaliście dostęp." };
  }

  let vis: Visibility;
  try {
    vis = await readVisibility(admin, input.provider, {
      ids: [...input.typed, ...stored.selected.map((s) => s.id)],
      listAll: input.viewer === "agency",
    });
  } catch (err) {
    return { ok: false, error: identityError(err, input.viewer) };
  }

  let taken: Map<string, string>;
  try {
    taken = await takenElsewhere(admin, input.clientId, input.provider);
  } catch {
    return { ok: false, error: "Nie udało się teraz sprawdzić - spróbuj ponownie za chwilę." };
  }
  const assets = classifyCheck({
    viewer: input.viewer,
    typed: input.typed,
    selected: stored.selected,
    visible: vis.visible,
    listAll: input.viewer === "agency",
    takenBy: taken,
    unassigned: vis.unassigned,
  });

  const identityChanges = !usesIdentity(input.provider, stored.credentials, vis.credentials);
  const switchBlockedBy = identityChanges
    ? stored.selected.filter((s) => !vis.visible.has(assetKey(s.id))).map((s) => displayAssetId(input.provider, s.id))
    : [];

  // Seen readable again: the page stops showing them as lost.
  const readable = new Set(stored.selected.map((s) => assetKey(s.id)).filter((k) => vis.visible.has(k)));
  if (readable.size) await clearRecoveredLosses(admin, input.clientId, input.provider, readable);

  return {
    ok: true,
    assets,
    identityChanges: identityChanges && stored.selected.length > 0,
    switchBlockedBy,
    identityName: input.viewer === "agency" ? vis.identityName : null,
  };
}

/** Best effort, as after a selection change in Ustawienia: the new accounts fill now, not in 30 minutes. */
async function kickSync(provider: ConnectionProvider, clientId: string): Promise<void> {
  const base = process.env.NEXT_PUBLIC_APP_URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return;
  const job = provider === "meta_ads" ? "refresh-ads-meta" : provider === "google_ads" ? "refresh-ads-google" : "refresh-ga4";
  try {
    await fetch(`${base}/api/cron/${job}?client=${encodeURIComponent(clientId)}`, {
      headers: { Authorization: `Bearer ${secret}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // The scheduled cron catches up regardless.
  }
}

/**
 * Every account a client adds themselves goes in front of a person at the
 * agency: the identities read every client's accounts, so the rules can only
 * prove the client knew the id and nobody else syncs it. Best effort.
 */
async function tellAgency(
  admin: SupabaseClient,
  clientId: string,
  provider: ConnectionProvider,
  added: VisibleAsset[]
): Promise<void> {
  if (!added.length || !process.env.RESEND_API_KEY || !process.env.NOTIFY_FROM_EMAIL) return;
  try {
    const [to, { data: client }] = await Promise.all([
      agencyRecipientsFor(admin, clientId),
      admin.from("clients").select("name, slug").eq("id", clientId).maybeSingle(),
    ]);
    if (!to.length || !client) return;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
    const mail = clientAttachedEmail({
      clientName: String(client.name),
      providerLabel: CONNECTION_LABEL[provider],
      assets: added.map((a) => ({ name: a.name, id: displayAssetId(provider, a.id) })),
      panelUrl: appUrl ? `${appUrl}/${encodeURIComponent(String(client.slug))}/polaczenia` : null,
    });
    await sendEmail(to, mail.subject, mail.html, mail.text);
  } catch (err) {
    console.warn("[connections] agency FYI not sent", err instanceof Error ? err.message : "error");
  }
}

/**
 * "Zapisz": add the picked assets to the client's integration through the
 * agency identity (re-verified here - the picks come from the browser).
 * Add-only; switching to the identity only when it reads everything the
 * client syncs today.
 */
export async function runAttach(
  admin: SupabaseClient,
  input: { clientId: string; provider: ConnectionProvider; viewer: Viewer; picks: string[] }
): Promise<AttachResponse> {
  if (input.viewer === "client") {
    const slot = await takeCheckSlot(admin, input.clientId);
    if (!slot.allowed) return { ok: false, error: throttled(slot.retryAfterMs) };
  }
  let stored: StoredIntegration;
  try {
    stored = await readIntegration(admin, input.clientId, input.provider);
  } catch {
    return { ok: false, error: "Nie udało się odczytać połączenia - spróbuj ponownie." };
  }

  let vis: Visibility;
  try {
    vis = await readVisibility(admin, input.provider, {
      ids: [...input.picks, ...stored.selected.map((s) => s.id)],
      listAll: false,
    });
  } catch (err) {
    return { ok: false, error: identityError(err, input.viewer) };
  }

  let taken: Map<string, string>;
  try {
    taken = await takenElsewhere(admin, input.clientId, input.provider);
  } catch {
    return { ok: false, error: "Nie udało się zapisać - spróbuj ponownie za chwilę." };
  }
  const identityChanges = !usesIdentity(input.provider, stored.credentials, vis.credentials);
  const plan = planAttach({
    viewer: input.viewer,
    picks: input.picks,
    selected: stored.selected.map((s) => s.id),
    visible: vis.visible,
    takenElsewhere: new Set(taken.keys()),
    identityChanges,
    strictTaken: input.provider === "ga4",
  });
  if (!plan.ok) {
    return {
      ok: false,
      error: attachRefusalMessage(plan, {
        viewer: input.viewer,
        provider: input.provider,
        label: (id) => {
          const name = stored.selected.find((s) => assetKey(s.id) === assetKey(id))?.name;
          const shown = displayAssetId(input.provider, id);
          return name ? `${name} (${shown})` : shown;
        },
      }),
    };
  }

  const accountIds =
    input.provider === "ga4"
      ? mergeGa4Properties(stored.accountIds, stored.selected.map((s) => s.id), plan.add, vis.visible)
      : mergeAdAccounts(stored.accountIds, plan.add, vis.visible, input.provider);
  const now = new Date().toISOString();

  // Credentials change only on a switch; the stored ciphertext stays otherwise.
  const { error } = stored.exists
    ? await admin
        .from("integrations")
        .update({
          account_ids: accountIds,
          ...(plan.switchIdentity ? { credentials_encrypted: encrypt(JSON.stringify(vis.credentials)) } : {}),
          updated_at: now,
        })
        .eq("client_id", input.clientId)
        .eq("provider", input.provider)
    : await admin.from("integrations").upsert(
        {
          client_id: input.clientId,
          provider: input.provider,
          credentials_encrypted: encrypt(JSON.stringify(vis.credentials)),
          account_ids: accountIds,
          updated_at: now,
        },
        { onConflict: "client_id,provider" }
      );
  if (error) {
    console.error("[connections] save failed", input.provider, error.code ?? error.message);
    return { ok: false, error: "Nie udało się zapisać - spróbuj ponownie." };
  }

  // Ids, never tokens: who added what is the audit trail.
  console.info(
    `[connections] ${input.provider} for client ${input.clientId}: +${plan.add.length} by ${input.viewer}` +
      `${plan.add.length ? ` (${plan.add.map((a) => a.id).join(", ")})` : ""}` +
      `${plan.switchIdentity ? ", moved to the agency identity" : ""}`
  );
  const readable = new Set(
    [...stored.selected.map((s) => s.id), ...plan.add.map((a) => a.id)].map(assetKey).filter((k) => vis.visible.has(k))
  );
  await Promise.all([
    logConnection(admin, input.clientId, input.provider, {
      by: input.viewer,
      at: now,
      action: plan.add.length ? "attach" : "switch",
    }),
    clearRecoveredLosses(admin, input.clientId, input.provider, readable),
    kickSync(input.provider, input.clientId),
    input.viewer === "client" ? tellAgency(admin, input.clientId, input.provider, plan.add) : Promise.resolve(),
  ]);
  return { ok: true, added: plan.add.length, switched: plan.switchIdentity };
}

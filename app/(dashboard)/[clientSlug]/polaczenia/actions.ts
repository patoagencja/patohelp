"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { isShareViewerEmail } from "@/lib/auth/login-policy";
import type { Viewer } from "@/lib/connections/attach";
import { MAX_TYPED_IDS, normalizeAssetId, parseAssetIds } from "@/lib/connections/ids";
import { runAttach, runCheck, type AttachResponse, type CheckResponse } from "@/lib/connections/service";
import { requireClientEditor } from "@/lib/integrations/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAgencyUser } from "@/lib/types";

const Provider = z.enum(["meta_ads", "google_ads", "ga4"]);

const CheckInput = z.object({
  clientSlug: z.string().min(1).max(100),
  provider: Provider,
  ids: z.string().max(2000),
});

const AttachInput = z.object({
  clientSlug: z.string().min(1).max(100),
  provider: Provider,
  ids: z.array(z.string().max(40)).max(500),
});

type Guarded = { ok: true; clientId: string; viewer: Viewer } | { ok: false; error: string };

/**
 * Agency users, and client users of exactly this client (requireClientEditor
 * matches users.client_id against the slug's client). A password link's
 * account is a shared, made-up login: it may look, never change anything.
 */
async function guard(clientSlug: string): Promise<Guarded> {
  const access = await requireClientEditor(clientSlug);
  if (!access.ok) return { ok: false, error: "Brak uprawnień do tego panelu." };
  const viewer: Viewer = isAgencyUser(access.role) ? "agency" : "client";
  if (viewer === "client" && isShareViewerEmail(access.user.email)) {
    return { ok: false, error: "Ten dostęp jest tylko do podglądu - połączenia zmienia osoba z kontem e-mail albo agencja." };
  }
  return { ok: true, clientId: access.clientId, viewer };
}

/** "Sprawdź": what our agency identity reads - a client sees only their own accounts and the ids they typed. */
export async function checkConnection(input: { clientSlug: string; provider: string; ids: string }): Promise<CheckResponse> {
  const parsed = CheckInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const { clientSlug, provider, ids } = parsed.data;

  const access = await guard(clientSlug);
  if (!access.ok) return access;

  const typed = parseAssetIds(provider, ids);
  if (typed.invalid.length) {
    return { ok: false, error: `Nie rozpoznajemy ID: ${typed.invalid.slice(0, 5).join(", ")}.` };
  }
  if (typed.tooMany) return { ok: false, error: `Wpisz najwyżej ${MAX_TYPED_IDS} ID naraz.` };

  return runCheck(createAdminClient(), { clientId: access.clientId, provider, viewer: access.viewer, typed: typed.ids });
}

/** "Zapisz": add the picked accounts through the agency identity (all checks repeated on the server). */
export async function attachAccounts(input: { clientSlug: string; provider: string; ids: string[] }): Promise<AttachResponse> {
  const parsed = AttachInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const { clientSlug, provider } = parsed.data;

  const access = await guard(clientSlug);
  if (!access.ok) return access;

  const picks: string[] = [];
  for (const raw of parsed.data.ids) {
    const id = normalizeAssetId(provider, raw);
    if (!id) return { ok: false, error: `Nie rozpoznajemy ID: ${raw}.` };
    if (!picks.includes(id)) picks.push(id);
  }
  // A client adds what they typed; only the agency picks from a long list.
  if (access.viewer === "client" && picks.length > MAX_TYPED_IDS) {
    return { ok: false, error: `Dodaj najwyżej ${MAX_TYPED_IDS} kont naraz.` };
  }

  const res = await runAttach(createAdminClient(), {
    clientId: access.clientId,
    provider,
    viewer: access.viewer,
    picks,
  });
  if (res.ok) revalidatePath(`/${clientSlug}`, "layout");
  return res;
}

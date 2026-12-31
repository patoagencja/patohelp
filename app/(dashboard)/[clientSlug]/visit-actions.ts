"use server";

import { z } from "zod";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  VISITS_META_KEY,
  alertSnapshot,
  clientVisitKey,
  dismissedEntry,
  parseVisitLog,
  visitedEntry,
  withVisitEntry,
  type VisitEntry,
} from "@/lib/visits/recap";

// The last-visit log behind "Co nowego od Twojej ostatniej wizyty" lives in
// the user's own auth user_metadata (no table, no migration). Written with
// the service role, so no auth cookie is rewritten from a background call;
// the change reaches the token at its next refresh, and getUser() reads it
// fresh before that. Works the same for client users, password-link
// accounts and agency users (keyed per client).

const input = z.object({
  client: z.string().min(1).max(64),
  // Attention alerts on screen (ids); null = the scan failed.
  alerts: z.array(z.string().min(1).max(200)).max(60).nullable(),
});

async function writeVisit(
  raw: unknown,
  next: (entry: VisitEntry | undefined, nowMs: number, snapshot: string | null) => VisitEntry | null
): Promise<void> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return;
  try {
    const supabase = createClient();
    // getUser() verifies the session and returns the metadata fresh; the
    // client row is read through RLS, so only a panel the user can open.
    const [userRes, clientRes] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from("clients").select("id").eq("slug", parsed.data.client).maybeSingle(),
    ]);
    const user = userRes.data.user;
    const clientId = clientRes.data?.id as string | undefined;
    if (!user || !clientId) return;
    const log = parseVisitLog(user.user_metadata);
    const key = clientVisitKey(clientId);
    const snapshot = parsed.data.alerts ? alertSnapshot(parsed.data.alerts) : null;
    const entry = next(log[key], Date.now(), snapshot);
    if (!entry) return;
    // Top-level keys merge (GoTrue), so only the visit log is replaced.
    const { error } = await createAdminClient().auth.admin.updateUserById(user.id, {
      user_metadata: { [VISITS_META_KEY]: withVisitEntry(log, key, entry) },
    });
    if (error) console.warn("[visits] could not save the visit", error.message);
  } catch (err) {
    // A lost visit only means the recap may show once more.
    console.warn("[visits] could not save the visit", (err as Error)?.message ?? err);
  }
}

/** Przegląd was opened: remember when, and which alerts were up. */
export async function recordOverviewVisit(client: string, alerts: string[] | null): Promise<void> {
  await writeVisit({ client, alerts }, visitedEntry);
}

/** "OK" on the recap: hide it until the next 2+ day gap. */
export async function dismissVisitRecap(client: string, alerts: string[] | null): Promise<void> {
  await writeVisit({ client, alerts }, dismissedEntry);
}

"use server";

import { z } from "zod";

import { requireClientEditor } from "@/lib/integrations/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { runTrackingAuditFor, type TrackingAuditResponse } from "@/lib/tracking-audit/run";
import { isAgencyUser } from "@/lib/types";

const Input = z.object({ clientSlug: z.string().min(1).max(100) });

/**
 * "Audyt mierzenia" → "Sprawdź". Agency users and client users of exactly
 * this client (requireClientEditor matches users.client_id against the
 * slug's client), password-link viewers included: the check only reads -
 * the client's public homepage, one GA4 event list and our own tables - and
 * is rate-limited per client (lib/tracking-audit/run.ts).
 */
export async function runTrackingAudit(input: { clientSlug: string }): Promise<TrackingAuditResponse> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Nieprawidłowe dane." };
  const access = await requireClientEditor(parsed.data.clientSlug);
  if (!access.ok) return { ok: false, error: "Brak dostępu do tego panelu." };
  return runTrackingAuditFor(createAdminClient(), {
    clientId: access.clientId,
    shop: access.clientType === "ecommerce",
    agency: isAgencyUser(access.role),
  });
}

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  APPROVALS_BUCKET,
  MAX_VERSION,
  isApprovalStatus,
  isMissingVersionColumns,
  isPlacement,
  kindOfMime,
  type ApprovalItem,
} from "@/lib/approvals/rules";
import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { isMissingTableError } from "@/lib/shop/parse";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Long enough for a client to watch every video of a zestaw without the
// links dying under them; the page signs fresh ones on every render.
const SIGNED_URL_SECONDS = 2 * 60 * 60;
// The tab shows the whole pending queue and recent history; older history
// stays in the table.
const ROW_LIMIT = 300;

export interface ApprovalsNav {
  /** False until migration 0050 has run. */
  available: boolean;
  pending: number;
  total: number;
}

/**
 * The nav's numbers for one client: how many designs wait for a decision and
 * whether anything was ever sent. Read through RLS. Never throws - a failed
 * read leaves the nav as it was before this feature (no tab for a client).
 */
export const getApprovalsNav = cache(async (clientId: string): Promise<ApprovalsNav> => {
  try {
    const supabase = createClient();
    // GET with limit(1), not a HEAD count: a HEAD answer has no body, so a
    // missing table would come back without its error code.
    const [pending, total] = await Promise.all([
      supabase
        .from("creative_approvals")
        .select("id", { count: "exact" })
        .eq("client_id", clientId)
        .eq("status", "pending")
        .limit(1),
      supabase.from("creative_approvals").select("id", { count: "exact" }).eq("client_id", clientId).limit(1),
    ]);
    if (isMissingTableError(pending.error) || isMissingTableError(total.error)) {
      return { available: false, pending: 0, total: 0 };
    }
    if (pending.error || total.error) return { available: true, pending: 0, total: 0 };
    return { available: true, pending: pending.count ?? 0, total: total.count ?? 0 };
  } catch {
    return { available: false, pending: 0, total: 0 };
  }
});

export type ApprovalsData =
  | { available: false }
  | {
      available: true;
      items: ApprovalItem[];
      failed: boolean;
      /** False until migration 0053 has run: no "Wyślij poprawioną wersję". */
      versions: boolean;
    };

type Row = {
  id: string;
  batch_id: string;
  batch_name: string | null;
  title: string;
  caption: string | null;
  placement: string | null;
  storage_path: string;
  mime_type: string;
  size_bytes: number | string;
  status: string;
  comment: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  parent_id?: string | null;
  version?: number | string | null;
};

const COLUMNS =
  "id, batch_id, batch_name, title, caption, placement, storage_path, mime_type, size_bytes, status, comment, decided_by, decided_at, created_at";

/**
 * Every design of the client the viewer may see (RLS decides), each with a
 * short-lived signed URL. The rows are read as the viewer; only then are
 * their files signed with the service role, so a URL is never made for a
 * file the viewer couldn't see.
 */
export async function loadApprovals(clientId: string): Promise<ApprovalsData> {
  const supabase = createClient();
  const read = (columns: string) =>
    supabase
      .from("creative_approvals")
      .select(columns)
      .eq("client_id", clientId)
      .order("created_at", { ascending: false })
      .limit(ROW_LIMIT);
  // Versions need migration 0053; before it the step-1 columns still read.
  let versions = true;
  let { data, error } = await read(`${COLUMNS}, parent_id, version`);
  if (error && error.code !== "42P01" && error.code !== "PGRST205" && isMissingVersionColumns(error)) {
    versions = false;
    ({ data, error } = await read(COLUMNS));
  }
  if (error) {
    if (isMissingTableError(error)) return { available: false };
    console.error("[approvals] read failed", error.message);
    return { available: true, items: [], failed: true, versions };
  }
  const rows = (data ?? []) as unknown as Row[];
  if (!rows.length) return { available: true, items: [], failed: false, versions };

  const admin = createAdminClient() as unknown as SupabaseClient;
  const [urls, deciders] = await Promise.all([
    signedUrls(admin, rows.map((r) => r.storage_path)),
    deciderLabels(admin, rows.map((r) => r.decided_by).filter((v): v is string => !!v)),
  ]);

  const items: ApprovalItem[] = [];
  for (const r of rows) {
    const kind = kindOfMime(r.mime_type);
    if (!kind || !isApprovalStatus(r.status)) continue;
    items.push({
      id: r.id,
      batchId: r.batch_id,
      batchName: r.batch_name,
      title: r.title,
      caption: r.caption,
      placement: isPlacement(r.placement) ? r.placement : null,
      mime: r.mime_type,
      kind,
      sizeBytes: Number(r.size_bytes) || 0,
      status: r.status,
      comment: r.comment,
      decidedAt: r.decided_at,
      decidedBy: r.decided_by ? deciders.get(r.decided_by) ?? null : null,
      createdAt: r.created_at,
      url: urls.get(r.storage_path) ?? null,
      parentId: r.parent_id ?? null,
      version: Math.min(MAX_VERSION, Math.max(1, Math.round(Number(r.version) || 1))),
    });
  }
  return { available: true, items, failed: false, versions };
}

async function signedUrls(admin: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const { data, error } = await admin.storage.from(APPROVALS_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (error) {
      console.error("[approvals] signing failed", error.message);
      return out;
    }
    for (const d of data ?? []) {
      if (d.path && d.signedUrl && !d.error) out.set(d.path, d.signedUrl);
    }
  } catch (err) {
    console.error("[approvals] signing failed", err);
  }
  return out;
}

/** Who decided, as the tab shows it: the address, or "Link z hasłem". */
async function deciderLabels(admin: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  try {
    const { data } = await admin.from("users").select("id, email").in("id", unique);
    for (const u of (data ?? []) as { id: string; email: string | null }[]) {
      if (!u.email) continue;
      out.set(u.id, isShareViewerEmail(u.email) ? "Link z hasłem" : u.email);
    }
  } catch {
    // Labels are a nicety; the decision itself still shows.
  }
  return out;
}

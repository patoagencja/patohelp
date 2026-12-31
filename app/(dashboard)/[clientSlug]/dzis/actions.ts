"use server";

import { z } from "zod";

import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { requireClientEditor } from "@/lib/integrations/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  MARK_TAG_MAX,
  MARK_TITLE_MAX,
  displayNameOf,
  isMarkKey,
  newMark,
  type MarkAuthor,
} from "@/lib/today/marks";
import { deleteMark, pruneMarks, writeMark } from "@/lib/today/marks-store";
import { isAgencyUser } from "@/lib/types";

// "Zrobione / Pomiń" on "Co dziś robimy". Agency users and client users of
// exactly this client (requireClientEditor), password-link accounts
// included - they are the client. The service-role write is safe because
// the guard has matched the user to the slug's client and the row is pinned
// to that client id. No revalidatePath: the list hides the row at once and
// refreshes itself after the undo window (today-action-list.tsx).

export type MarkActionResult = { ok: true } | { ok: false; error: string };

const NO_ACCESS = "Brak dostępu do tego panelu.";
const FAILED = "Nie udało się zapisać. Spróbuj ponownie.";

const client = z.string().min(1).max(100);
const key = z.string().refine(isMarkKey);

const MarkInput = z.object({
  client,
  key,
  status: z.enum(["done", "skipped"]),
  // The row's own words, kept for the weekly recap (newMark trims and caps;
  // the slack here only refuses absurd payloads).
  title: z.string().max(MARK_TITLE_MAX * 4),
  tag: z.string().max(MARK_TAG_MAX * 4),
});

const UnmarkInput = z.object({ client, key });

export async function markTodayAction(input: {
  client: string;
  key: string;
  status: "done" | "skipped";
  title: string;
  tag: string;
}): Promise<MarkActionResult> {
  const parsed = MarkInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: FAILED };
  const access = await requireClientEditor(parsed.data.client);
  if (!access.ok) return { ok: false, error: NO_ACCESS };

  const user = access.user;
  const link = isShareViewerEmail(user.email);
  const by: MarkAuthor = {
    id: user.id,
    kind: isAgencyUser(access.role) ? "agency" : link ? "link" : "client",
    // A link account is shared by everyone holding the password: no name.
    name: link ? null : displayNameOf(user.email, user.user_metadata as Record<string, unknown> | undefined),
  };
  const mark = newMark({
    key: parsed.data.key,
    status: parsed.data.status,
    at: new Date().toISOString(),
    by,
    title: parsed.data.title,
    tag: parsed.data.tag,
  });
  if (!mark) return { ok: false, error: FAILED };

  const admin = createAdminClient();
  if (!(await writeMark(admin, access.clientId, mark))) return { ok: false, error: FAILED };
  await pruneMarks(admin, access.clientId);
  return { ok: true };
}

/** "Cofnij": the action shows again (it is still on today's list if it still applies). */
export async function unmarkTodayAction(input: { client: string; key: string }): Promise<MarkActionResult> {
  const parsed = UnmarkInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: FAILED };
  const access = await requireClientEditor(parsed.data.client);
  if (!access.ok) return { ok: false, error: NO_ACCESS };
  if (!(await deleteMark(createAdminClient(), access.clientId, parsed.data.key))) {
    return { ok: false, error: "Nie udało się cofnąć. Spróbuj ponownie." };
  }
  return { ok: true };
}

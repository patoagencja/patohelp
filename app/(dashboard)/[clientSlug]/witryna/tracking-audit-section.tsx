import { getClientWebsite } from "@/lib/branding/website";
import { getViewer } from "@/lib/dashboard/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { readLastAudit } from "@/lib/tracking-audit/store";

import { TrackingAudit } from "./tracking-audit";

/**
 * Reads for the "Audyt mierzenia" card: the last stored result and the
 * website address, both from our own tables (service role, for a client id
 * the page already resolved through RLS). Nothing external on page load.
 */
export async function TrackingAuditSection({
  clientId,
  clientSlug,
  shop,
}: {
  clientId: string;
  clientSlug: string;
  shop: boolean;
}) {
  const admin = createAdminClient();
  const [stored, website, viewer] = await Promise.all([
    readLastAudit(admin, clientId),
    getClientWebsite(admin, clientId),
    getViewer(),
  ]);
  return (
    <TrackingAudit
      clientSlug={clientSlug}
      // A result from before a client-type change is the wrong kind of audit.
      initial={stored && stored.shop === shop ? stored : null}
      shop={shop}
      websiteUrl={website.websiteUrl}
      agency={viewer.isAgency}
    />
  );
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { isShareViewerEmail } from "@/lib/auth/login-policy";
import { loadConnectionCards } from "@/lib/connections/load";
import { requireClientEditor } from "@/lib/integrations/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAgencyUser } from "@/lib/types";

import { ConnectionCard } from "./connection-card";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Połączenia" };

/**
 * Where the panel's data comes from, for the agency and the client's own
 * people. Every connection goes through one permanent, read-only agency
 * identity per platform; the client only grants it access in their own
 * account - nobody logs in to Meta or Google from here. Reads Supabase only.
 */
export default async function ConnectionsPage({ params }: { params: { clientSlug: string } }) {
  const access = await requireClientEditor(params.clientSlug);
  if (!access.ok) redirect(access.status === 401 ? "/login" : `/${params.clientSlug}`);

  const agency = isAgencyUser(access.role);
  // A password link's shared account may look, never change anything.
  const canEdit = agency || !isShareViewerEmail(access.user.email);
  // Guard above: agency, or a user of exactly this client. Integrations are
  // agency-only under RLS, so the read goes through the service role and
  // only status, names and ids reach the page - never a credential.
  const cards = await loadConnectionCards(createAdminClient(), access.clientId, { agency });

  return (
    <div className="space-y-6 px-4 pb-6 pt-6 sm:px-6 md:pt-8">
      <PageHeader
        title="Połączenia"
        description="Skąd panel bierze dane. Wystarczy raz dodać nasz dostęp „tylko do odczytu” w Waszym koncie - połączenie nie wygasa i nie zależy od niczyjego hasła."
      />
      <div className="grid gap-4 lg:grid-cols-3">
        {cards.map((card) => (
          <ConnectionCard
            key={card.provider}
            data={card}
            clientSlug={params.clientSlug}
            agency={agency}
            canEdit={canEdit}
          />
        ))}
      </div>
      <p className="max-w-3xl px-1 text-xs text-muted-foreground">
        Nasz dostęp pozwala tylko czytać wyniki - nie zmienia kampanii, budżetów ani ustawień. Możecie go w każdej chwili
        usunąć w swoim koncie; wtedy panel przestanie pobierać dane z tego źródła, a my damy znać e-mailem.
      </p>
    </div>
  );
}

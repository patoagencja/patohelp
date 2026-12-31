import { redirect } from "next/navigation";

import { ApprovalsPage } from "@/components/dashboard/approvals/approvals-page";
import { loadApprovals } from "@/lib/approvals/load";
import { getClientBySlug, getViewer } from "@/lib/dashboard/context";

export const dynamic = "force-dynamic";

/**
 * "Do akceptacji": designs the agency sent for the client's approval. The
 * client looks at each one in a big preview and clicks "Akceptuję" or writes
 * what to change; the agency uploads here and follows the answers.
 */
export default async function AkceptacjaPage({ params }: { params: { clientSlug: string } }) {
  const [client, viewer] = await Promise.all([getClientBySlug(params.clientSlug), getViewer()]);
  if (!client) redirect("/login");
  const data = await loadApprovals(client.id);
  return (
    <ApprovalsPage clientName={client.name} clientSlug={params.clientSlug} isAgency={viewer.isAgency} data={data} />
  );
}

import { AskUsHost } from "@/components/dashboard/ask-us/ask-us-host";
import { getAskUsState } from "@/lib/ask-us/load";
import { getViewer } from "@/lib/dashboard/context";

/**
 * Decides whether this panel gets "Zapytaj nas": client viewers only
 * (password-link accounts included - they are client users too; agency
 * users answer in "Pytania klientów" instead), and only once migration
 * 0052 has run. Streams in under its own Suspense, so the shell never waits
 * for it; until it lands the cards simply show no button.
 */
export async function AskUsGate({ clientId, clientSlug }: { clientId: string; clientSlug: string }) {
  const [viewer, state] = await Promise.all([getViewer(), getAskUsState(clientId)]);
  if (!viewer.userId || viewer.isAgency || !state.available) return null;
  return <AskUsHost clientSlug={clientSlug} initialCount={state.count} />;
}

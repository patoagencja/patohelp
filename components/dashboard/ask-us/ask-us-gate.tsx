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
  // The viewer is the layout's own read (request-cached, already in by the
  // time this streams): agency page views skip the count entirely.
  const viewer = await getViewer();
  if (!viewer.userId || viewer.isAgency) return null;
  const state = await getAskUsState(clientId);
  if (!state.available) return null;
  return <AskUsHost clientSlug={clientSlug} initialCount={state.count} />;
}

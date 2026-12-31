import { DatabaseZap, TriangleAlert } from "lucide-react";

import { AdsPageHeader } from "@/components/dashboard/ads-page-intro";
import { ApprovalsBoard } from "@/components/dashboard/approvals/approvals-board";
import { UploadPanel } from "@/components/dashboard/approvals/upload-panel";
import { EmptyState } from "@/components/dashboard/empty-state";
import { StatusChip } from "@/components/ui/primitives";
import type { ApprovalsData } from "@/lib/approvals/load";
import { APPROVALS_MIGRATION, awaitingRevision, countByStatus, projectsCount } from "@/lib/approvals/rules";

/**
 * The "Do akceptacji" page below the shell: header with the queue's state,
 * the agency's upload panel, then the board (preview + decision, queue,
 * history). Data comes in ready (lib/approvals/load.ts); without the
 * migration the agency is told to run it and a client sees a calm empty
 * page - nothing crashes.
 */
export function ApprovalsPage({
  clientName,
  clientSlug,
  isAgency,
  data,
}: {
  clientName: string;
  clientSlug: string;
  isAgency: boolean;
  data: ApprovalsData;
}) {
  const pad = "min-w-0 space-y-8 px-4 py-6 sm:px-6 md:py-8";

  if (!data.available) {
    return (
      <div className={pad}>
        <AdsPageHeader kicker="Akceptacja kreacji" title="Do akceptacji" />
        {isAgency ? (
          <EmptyState
            icon={DatabaseZap}
            title="Funkcja wymaga aktualizacji bazy"
            description={
              <>
                Uruchom w Supabase (SQL Editor) migrację{" "}
                <span className="font-mono text-[13px]">{APPROVALS_MIGRATION}</span>. Doda tabelę i prywatny schowek
                na pliki. Do tego czasu klient nie widzi tej zakładki.
              </>
            }
          />
        ) : (
          <EmptyState
            title="Nic nie czeka na akceptację"
            description="Gdy agencja przygotuje nowe projekty reklam, pojawią się tutaj do obejrzenia."
          />
        )}
      </div>
    );
  }

  const counts = countByStatus(data.items);
  // Sent back and still without a newer version: the agency's to-do.
  const toRevise = isAgency && data.versions ? awaitingRevision(data.items).length : 0;
  const lead = isAgency
    ? "Wyślij klientowi projekty reklam. Zobaczysz, co zaakceptował, a co wraca do poprawki."
    : "Nowe projekty reklam od agencji. Obejrzyj każdy i kliknij „Akceptuję” albo napisz, co poprawić.";

  return (
    <div className={pad}>
      <AdsPageHeader
        kicker={isAgency ? `Akceptacja kreacji · ${clientName}` : "Projekty reklam od agencji"}
        title="Do akceptacji"
        lead={lead}
        actions={
          counts.total ? (
            <>
              {counts.pending ? (
                <StatusChip tone="amber">
                  {isAgency
                    ? `Czeka na klienta: ${projectsCount(counts.pending)}`
                    : `Do obejrzenia: ${projectsCount(counts.pending)}`}
                </StatusChip>
              ) : toRevise ? null : (
                <StatusChip tone="lime">Wszystko przejrzane</StatusChip>
              )}
              {toRevise ? <StatusChip tone="coral">Do poprawki: {projectsCount(toRevise)}</StatusChip> : null}
            </>
          ) : null
        }
      />
      {isAgency ? <UploadPanel clientSlug={clientSlug} /> : null}
      {data.failed ? (
        <EmptyState
          icon={TriangleAlert}
          title="Nie udało się wczytać projektów"
          description="Odśwież stronę za chwilę. Jeśli to się powtarza, daj znać agencji."
        />
      ) : (
        <ApprovalsBoard clientSlug={clientSlug} items={data.items} isAgency={isAgency} versions={data.versions} />
      )}
    </div>
  );
}

import { DatabaseZap } from "lucide-react";

import { QuestionInboxList } from "@/components/dashboard/ask-us/inbox-list";
import { loadAgencyInbox, type InboxData } from "@/lib/ask-us/load";
import { ASK_MIGRATION, plQuestions } from "@/lib/ask-us/rules";

export const INBOX_ANCHOR = "pytania";

/**
 * "Pytania klientów" on the agency's client list: every client's "Zapytaj
 * nas" questions, newest first, each with a link to the place it was asked
 * from and the "Odpisaliśmy" toggle. The caller has checked the viewer is
 * an agency user. Streams in under Suspense; a failed read is said in the
 * card, never fails the page.
 */
export async function ClientQuestionsSection({
  clients,
}: {
  clients: { id: string; slug: string; name: string }[];
}) {
  const data = await loadAgencyInbox(clients).catch((): InboxData => ({ available: true, items: [], open: 0, failed: true }));
  return <ClientQuestionsCard data={data} />;
}

/** The card itself - pure, so a fixture can render it too. */
export function ClientQuestionsCard({ data }: { data: InboxData }) {
  const lead = !data.available
    ? null
    : data.failed
      ? "Nie udało się wczytać pytań - odśwież stronę za chwilę."
      : data.open > 0
        ? `${data.open === 1 ? "Czeka" : "Czekają"} na odpowiedź: ${plQuestions(data.open)}. Najnowsze na górze.`
        : data.items.length > 0
          ? "Na wszystkie pytania odpisaliśmy. Najnowsze na górze."
          : null;

  return (
    <section
      id={INBOX_ANCHOR}
      aria-labelledby={`${INBOX_ANCHOR}-title`}
      className="glass scroll-mt-24 rounded-glass p-6 sm:p-7"
    >
      <div className="min-w-0">
        <p className="kick">Zapytaj nas · od klientów</p>
        <h2 id={`${INBOX_ANCHOR}-title`} className="mt-2 text-[22px] font-medium tracking-[-0.03em]">
          Pytania klientów
        </h2>
        {lead ? <p className="mt-1 text-sm text-ink-2">{lead}</p> : null}
      </div>

      {!data.available ? (
        <p className="mt-5 flex max-w-xl items-start gap-2.5 rounded-[16px] bg-chip px-3.5 py-3 text-sm text-ink-2">
          <DatabaseZap className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
          <span>
            Pytania z „Zapytaj nas” pojawią się tutaj po aktualizacji bazy. Do tego czasu klienci nie widzą przycisku.
            <span className="block text-[13px] text-ink-3">migracja {ASK_MIGRATION}</span>
          </span>
        </p>
      ) : data.items.length === 0 && !data.failed ? (
        <p className="mt-5 max-w-xl text-sm leading-relaxed text-ink-3">
          Klienci mogą zapytać o każdy kafelek, wykres, kampanię i alert prosto z panelu. Pytanie przyjdzie mailem, a tutaj
          oznaczysz, że odpisaliśmy.
        </p>
      ) : data.items.length > 0 ? (
        <QuestionInboxList items={data.items} />
      ) : null}
    </section>
  );
}

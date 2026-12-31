"use client";

import { useTransition } from "react";
import { CheckCheck } from "lucide-react";
import { toast } from "sonner";

import { decideCreativeBatch } from "@/app/(dashboard)/[clientSlug]/akceptacja/actions";
import { ApprovalMedia } from "@/components/dashboard/approvals/approval-media";
import { VersionPill, batchTitle, day } from "@/components/dashboard/approvals/atoms";
import { ModalShell } from "@/components/dashboard/approvals/modal-shell";
import { Button } from "@/components/ui/button";
import { plPlural, projectsCount, type ApprovalBatch, type ApprovalItem } from "@/lib/approvals/rules";

/** Thumbnails shown in the confirm step; the rest are counted. */
const SHOWN = 8;

/**
 * The confirm step of "Akceptuję cały zestaw": every pending design of the
 * zestaw in small, so nothing is approved unseen, and one clear button with
 * the count on it. Approves exactly these ids (the server skips any that
 * were decided meanwhile).
 */
export function BatchConfirmDialog({
  batch,
  clientSlug,
  onClose,
  onApproved,
}: {
  batch: ApprovalBatch<ApprovalItem>;
  clientSlug: string;
  onClose: () => void;
  onApproved: (ids: string[]) => void;
}) {
  const [busy, startTransition] = useTransition();
  const n = batch.items.length;
  const shown = batch.items.slice(0, SHOWN);
  const rest = n - shown.length;

  const confirm = () =>
    startTransition(async () => {
      const res = await decideCreativeBatch({
        clientSlug,
        batchId: batch.batchId,
        ids: batch.items.map((i) => i.id),
      }).catch(() => ({ ok: false as const, error: "Brak połączenia z serwerem. Spróbuj ponownie." }));
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const skipped = n - res.approved.length;
      toast.success(`Zaakceptowano ${projectsCount(res.approved.length)}`, {
        description:
          skipped > 0
            ? `${projectsCount(skipped)} ${plPlural(skipped, "miał", "miały", "miało")} już decyzję.`
            : res.notified
              ? "Agencja dostała jedno powiadomienie o całym zestawie."
              : "Agencja zobaczy to w panelu.",
      });
      onApproved(res.approved);
    });

  return (
    <ModalShell labelledBy="akceptacja-zestaw-tytul" onClose={onClose} locked={busy} className="max-w-lg">
      <div className="min-h-0 space-y-5 overflow-y-auto p-5 pt-6 sm:p-7">
        <div className="flex items-start gap-3.5 pr-12">
          <span
            aria-hidden
            className="grid h-12 w-12 shrink-0 place-items-center rounded-[16px] bg-positive-soft text-positive"
          >
            <CheckCheck className="h-6 w-6" strokeWidth={2} />
          </span>
          <div className="min-w-0 space-y-1">
            <h2 id="akceptacja-zestaw-tytul" className="text-[1.3rem] font-medium leading-tight tracking-[-0.03em]">
              Zaakceptować cały zestaw?
            </h2>
            <p className="text-sm text-ink-3">
              <span className="font-medium text-foreground">{batchTitle(batch)}</span> · {projectsCount(n)} · wysłane{" "}
              {day(batch.createdAt)}
            </p>
          </div>
        </div>

        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-2.5" aria-label="Projekty w zestawie">
          {shown.map((i) => (
            <li key={i.id} className="min-w-0">
              <span className="relative block aspect-square overflow-hidden rounded-[14px] bg-chip">
                <ApprovalMedia item={i} variant="thumb" />
                {i.version > 1 ? (
                  <VersionPill version={i.version} className="absolute right-1 top-1 px-1.5 text-[10px] [&_svg]:hidden" />
                ) : null}
              </span>
              <span className="mt-1 block truncate text-xs text-ink-2" title={i.title}>
                {i.title}
              </span>
            </li>
          ))}
          {rest > 0 ? (
            <li className="grid aspect-square place-items-center rounded-[14px] bg-chip text-sm font-medium text-ink-2">
              +{rest}
            </li>
          ) : null}
        </ul>

        <p className="text-sm leading-relaxed text-ink-2">
          {n === 1 ? "Projekt dostanie" : "Każdy z nich dostanie"} status „Zaakceptowane”, a agencja jedno powiadomienie.
          Jeśli któryś wymaga poprawki, zamknij to okno i odpowiedz na niego osobno.
        </p>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" size="pill" variant="ghost" onClick={onClose} disabled={busy}>
            Anuluj
          </Button>
          <Button type="button" size="pill" onClick={confirm} disabled={busy} className="sm:min-w-[14rem]">
            <CheckCheck aria-hidden strokeWidth={2.2} />
            {busy ? "Zapisuję…" : `Akceptuję ${projectsCount(n)}`}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}

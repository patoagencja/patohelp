"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { setQuestionAnswered } from "@/app/(dashboard)/clients/question-actions";
import { askedAt } from "@/components/dashboard/ask-us/format";
import { Button } from "@/components/ui/button";
import { SegmentedTrack, segmentedItem, segmentedTrack } from "@/components/ui/segmented";
import type { InboxQuestion } from "@/lib/ask-us/load";
import { NOTE_MAX } from "@/lib/ask-us/rules";
import { cn } from "@/lib/utils";

const COLLAPSED = 6;
// Same tile as the agency's to-do list (agency-todo.tsx CLIENT_AVATAR); not
// imported, because that module pulls server-only reads into this bundle.
const CLIENT_AVATAR =
  "flex shrink-0 items-center justify-center rounded-xl bg-muted font-semibold uppercase text-foreground";
type Filter = "open" | "all";


/**
 * The agency's list: "Czekają" first view when anything waits, newest
 * first, the first few with "Pokaż wszystkie". State is kept per row so a
 * toggle answers at once; the server confirms (or the row flips back).
 */
export function QuestionInboxList({ items }: { items: InboxQuestion[] }) {
  const [rows, setRows] = useState(items);
  const openCount = rows.filter((r) => r.status === "open").length;
  const [filter, setFilter] = useState<Filter>(openCount > 0 ? "open" : "all");
  const [showAll, setShowAll] = useState(false);
  // A row answered while "Czekają" is on screen stays there (with its note
  // field) until the view changes, instead of vanishing under the cursor.
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const shown = filter === "open" ? rows.filter((r) => r.status === "open" || touched.has(r.id)) : rows;
  const visible = showAll ? shown : shown.slice(0, COLLAPSED);

  const update = (id: string, patch: Partial<InboxQuestion>) => {
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setTouched((s) => (s.has(id) ? s : new Set(s).add(id)));
  };
  const pick = (next: Filter) => {
    setFilter(next);
    setShowAll(false);
    setTouched(new Set());
  };

  return (
    <div className="mt-5 space-y-4">
      <SegmentedTrack role="group" aria-label="Które pytania" className={cn(segmentedTrack, "max-w-full")}>
        <button
          type="button"
          aria-pressed={filter === "open"}
          onClick={() => pick("open")}
          className={segmentedItem(filter === "open", "min-h-10 gap-1.5 px-4")}
        >
          Czekają <span className="tabular-nums opacity-60">{openCount}</span>
        </button>
        <button
          type="button"
          aria-pressed={filter === "all"}
          onClick={() => pick("all")}
          className={segmentedItem(filter === "all", "min-h-10 gap-1.5 px-4")}
        >
          Wszystkie <span className="tabular-nums opacity-60">{rows.length}</span>
        </button>
      </SegmentedTrack>

      {visible.length === 0 ? (
        <p className="rounded-[18px] bg-chip px-4 py-3.5 text-sm text-ink-2">
          Nic nie czeka - na wszystkie pytania odpisaliśmy.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {visible.map((q) => (
            <InboxRow key={q.id} q={q} onChange={(patch) => update(q.id, patch)} />
          ))}
        </ul>
      )}

      {shown.length > COLLAPSED ? (
        <div className="flex justify-center">
          <Button type="button" variant="chip" size="pill" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Pokaż mniej" : `Pokaż wszystkie (jeszcze ${shown.length - COLLAPSED})`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function InboxRow({ q, onChange }: { q: InboxQuestion; onChange: (patch: Partial<InboxQuestion>) => void }) {
  const [note, setNote] = useState(q.agencyNote ?? "");
  // The note field opens right after "Odpisaliśmy" (or on "Dodaj notatkę");
  // otherwise an answered row shows its note as text, so a long list of
  // answered questions doesn't turn into a wall of empty boxes.
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const answered = q.status === "answered";
  const noteDirty = note.trim() !== (q.agencyNote ?? "");
  const switchId = `odpisalismy-${q.id}`;
  const noteId = `notatka-${q.id}`;

  const save = (nextAnswered: boolean, nextNote: string) => {
    const before = { status: q.status, answeredAt: q.answeredAt, agencyNote: q.agencyNote };
    // Optimistic: the toggle answers at once.
    onChange({ status: nextAnswered ? "answered" : "open", answeredAt: nextAnswered ? q.answeredAt ?? new Date().toISOString() : null });
    startTransition(async () => {
      const res = await setQuestionAnswered({ id: q.id, answered: nextAnswered, note: nextNote }).catch(() => ({
        ok: false as const,
        error: "Brak połączenia z serwerem. Spróbuj ponownie.",
      }));
      if (!res.ok) {
        onChange(before);
        toast.error(res.error);
        return;
      }
      onChange({ status: res.status, answeredAt: res.answeredAt, agencyNote: res.note });
      setNote(res.note ?? "");
      if (nextAnswered && before.status === "answered") {
        setEditing(false);
        if (nextNote.trim() !== (before.agencyNote ?? "")) toast.success("Zapisano notatkę");
      }
    });
  };

  return (
    <li className="py-4 first:pt-1 last:pb-1">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="flex min-w-0 flex-1 gap-3">
          <span aria-hidden className={cn(CLIENT_AVATAR, "h-9 w-9 text-xs")}>
            {q.clientName.slice(0, 2)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px] text-ink-3">
              <span className="text-[15px] font-medium tracking-[-0.01em] text-foreground">{q.clientName}</span>
              <time dateTime={q.createdAt} className="tabular-nums">
                {askedAt(q.createdAt)}
              </time>
              {q.askedBy ? <span className="min-w-0 truncate">· {q.askedBy}</span> : null}
            </p>
            <p className="mt-1.5 whitespace-pre-line break-words text-[15px] leading-relaxed [overflow-wrap:anywhere]">
              {q.question}
            </p>
            <Link
              href={q.href}
              className="mt-2 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-chip px-3 py-1 text-[13px] font-medium text-foreground transition-colors hover:bg-[var(--chip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Otwórz to miejsce w panelu klienta"
            >
              <span className="min-w-0 truncate">{q.where}</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
            </Link>
          </div>
        </div>

        {/* Toggle: a real switch, labelled by its words. */}
        <div className="flex items-center gap-2.5 pl-12 sm:pl-0">
          {pending ? <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-hidden /> : null}
          <label htmlFor={switchId} className={cn("text-sm font-medium", answered ? "text-positive" : "text-ink-2")}>
            Odpisaliśmy
          </label>
          <button
            id={switchId}
            type="button"
            role="switch"
            aria-checked={answered}
            disabled={pending}
            onClick={() => {
              setEditing(!answered);
              save(!answered, note);
            }}
            className={cn(
              "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-70",
              "before:absolute before:-inset-2 before:content-['']",
              answered ? "bg-positive" : "bg-anchor/20"
            )}
          >
            <span
              aria-hidden
              className={cn(
                "h-6 w-6 rounded-full bg-background shadow-sm transition-transform duration-200 motion-reduce:transition-none",
                answered ? "translate-x-5" : "translate-x-0"
              )}
            />
          </button>
        </div>
      </div>

      {answered && !editing ? (
        <div className="mt-2.5 space-y-1.5 pl-12">
          {q.agencyNote ? (
            <p className="whitespace-pre-line break-words rounded-[14px] bg-chip px-3.5 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere]">
              <span className="kick mr-1.5 text-[10.5px]">Notatka</span>
              {q.agencyNote}
            </p>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] tabular-nums text-ink-3">
            {q.answeredAt ? <span>Oznaczone {askedAt(q.answeredAt)}</span> : null}
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex min-h-8 items-center rounded-full font-medium text-ink-2 underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {q.agencyNote ? "Edytuj notatkę" : "Dodaj notatkę dla klienta"}
            </button>
          </p>
        </div>
      ) : null}

      {answered && editing ? (
        <div className="mt-3 space-y-2 pl-12">
          <label htmlFor={noteId} className="block text-[13px] text-ink-3">
            Notatka <span className="text-ink-3">(opcjonalnie, klient ją zobaczy w „Twoje pytania”)</span>
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <textarea
              id={noteId}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={NOTE_MAX}
              rows={2}
              placeholder="np. Odpisaliśmy mailem - spadek to koniec promocji świątecznej."
              className="min-h-[3.25rem] w-full flex-1 resize-y rounded-[14px] border border-transparent bg-chip px-3.5 py-2.5 text-sm leading-relaxed outline-none transition-[background-color,box-shadow] placeholder:text-ink-3 hover:bg-[var(--chip-hover)] focus:bg-card focus:ring-2 focus:ring-ring dark:focus:bg-[var(--chip-hover)]"
            />
            {noteDirty ? (
              <Button type="button" variant="chip" size="pill" disabled={pending} onClick={() => save(true, note)}>
                Zapisz notatkę
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="pill" onClick={() => setEditing(false)}>
                Gotowe
              </Button>
            )}
          </div>
          {q.answeredAt ? (
            <p className="text-[12px] tabular-nums text-ink-3">Oznaczone {askedAt(q.answeredAt)}</p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

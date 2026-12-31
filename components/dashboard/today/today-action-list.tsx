"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { toast } from "sonner";

import { markTodayAction, unmarkTodayAction } from "@/app/(dashboard)/[clientSlug]/dzis/actions";
import { cn } from "@/lib/utils";

export interface MarkableAction {
  /** Stable key (lib/today/marks). */
  key: string;
  title: string;
  /** The tag's words ("Cel zagrożony"), kept with the mark for the recap. */
  tag: string;
  /** The row's link, rendered on the server. */
  content: ReactNode;
}

/** How long "Cofnij" stays on offer. */
const UNDO_MS = 6000;
/** The row's fade-out before it leaves the list. */
const LEAVE_MS = 180;

type Status = "done" | "skipped";

const SAVE_FAILED = "Nie udało się zapisać. Spróbuj ponownie.";

const BTN =
  "inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";

const without = (set: ReadonlySet<string>, key: string) => {
  const next = new Set(set);
  next.delete(key);
  return next;
};
const withKey = (set: ReadonlySet<string>, key: string) => new Set(set).add(key);

/**
 * "Co dziś robimy" with "Zrobione" / "Pomiń" on every row. A click hides
 * the row at once and saves the mark; the toast offers "Cofnij" for a few
 * seconds. The page is refreshed only once that window has passed, so an
 * undo just shows the row again (it is still in the props) and the freed
 * slot fills with the next action afterwards, not under the user's thumb.
 */
export function TodayActionList({
  client,
  rows,
  empty,
}: {
  client: string;
  rows: MarkableAction[];
  /** Shown once every row here has been marked (before the refresh brings more). */
  empty: ReactNode;
}) {
  const router = useRouter();
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const listRef = useRef<HTMLOListElement>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // The save in flight per key: an undo waits for it, so the delete never
  // lands before the write it undoes.
  const writes = useRef(new Map<string, Promise<string | null>>());
  const timers = useRef(new Map<string, number>());
  const leaveTimers = useRef(new Map<string, number>());

  useEffect(() => {
    const refreshes = timers.current;
    const leaves = leaveTimers.current;
    return () => {
      for (const t of refreshes.values()) window.clearTimeout(t);
      for (const t of leaves.values()) window.clearTimeout(t);
    };
  }, []);

  const clearTimer = (key: string) => {
    const t = timers.current.get(key);
    if (t !== undefined) window.clearTimeout(t);
    timers.current.delete(key);
  };

  const hide = (key: string) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.clearTimeout(leaveTimers.current.get(key));
    setLeaving((s) => withKey(s, key));
    leaveTimers.current.set(
      key,
      window.setTimeout(
        () => {
          leaveTimers.current.delete(key);
          setGone((s) => withKey(s, key));
          setLeaving((s) => without(s, key));
        },
        reduce ? 0 : LEAVE_MS
      )
    );
  };

  const show = (key: string) => {
    window.clearTimeout(leaveTimers.current.get(key));
    leaveTimers.current.delete(key);
    setGone((s) => without(s, key));
    setLeaving((s) => without(s, key));
  };

  /**
   * The clicked button is about to vanish: once the row is out, hand focus
   * to the next row's link, or to the section's heading.
   */
  const moveFocus = () => {
    if (!listRef.current?.contains(document.activeElement)) return;
    window.setTimeout(() => {
      const next = listRef.current?.querySelector<HTMLElement>("li[data-key]:not([data-leaving]) a");
      const heading = document.getElementById("dzis-robimy");
      if (next) next.focus({ preventScroll: true });
      else if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }, LEAVE_MS + 20);
  };

  const undo = (row: MarkableAction) => {
    const write = writes.current.get(row.key);
    writes.current.delete(row.key);
    clearTimer(row.key);
    show(row.key);
    void (async () => {
      if (write) await write;
      const res = await unmarkTodayAction({ client, key: row.key }).catch(() => null);
      if (!res?.ok) {
        // The mark is still saved: keep the list in line with it.
        hide(row.key);
        toast.error(res && !res.ok ? res.error : "Nie udało się cofnąć. Spróbuj ponownie.");
        return;
      }
      // A refresh in the meantime dropped the row from the props: fetch it back.
      if (!rowsRef.current.some((r) => r.key === row.key)) router.refresh();
    })();
  };

  const mark = (row: MarkableAction, status: Status) => {
    moveFocus();
    hide(row.key);
    // Resolves to null when saved, else the words to show.
    const write = markTodayAction({ client, key: row.key, status, title: row.title, tag: row.tag })
      .then((r) => (r.ok ? null : r.error))
      .catch(() => SAVE_FAILED);
    writes.current.set(row.key, write);
    const opts = {
      description: row.title,
      duration: UNDO_MS,
      action: { label: "Cofnij", onClick: () => undo(row) },
    };
    const toastId = status === "done" ? toast.success("Zrobione", opts) : toast("Pominięte", opts);
    void write.then((error) => {
      // Undone (or marked again) in the meantime: that flow owns the row now.
      if (writes.current.get(row.key) !== write) return;
      if (error) {
        writes.current.delete(row.key);
        toast.dismiss(toastId);
        show(row.key);
        toast.error(error);
        return;
      }
      clearTimer(row.key);
      timers.current.set(
        row.key,
        window.setTimeout(() => {
          timers.current.delete(row.key);
          if (writes.current.get(row.key) === write) writes.current.delete(row.key);
          // The next action takes the slot; the weekly recap catches up.
          router.refresh();
        }, UNDO_MS)
      );
    });
  };

  const visible = rows.filter((r) => !gone.has(r.key));
  if (visible.length === 0) return <>{empty}</>;

  return (
    <ol ref={listRef} className="space-y-2.5">
      {visible.map((r) => {
        const isLeaving = leaving.has(r.key);
        return (
          <li
            key={r.key}
            data-key={r.key}
            data-leaving={isLeaving ? "" : undefined}
            className={cn(
              "rounded-[22px] bg-chip transition-[background-color,opacity,transform] duration-200 has-[>a:hover]:bg-[var(--chip-hover)]",
              isLeaving && "pointer-events-none opacity-0 motion-safe:scale-[0.98]"
            )}
          >
            {r.content}
            <div className="flex items-center justify-end gap-1 px-2.5 pb-2.5 print:hidden sm:px-3 sm:pb-3">
              <button
                type="button"
                onClick={() => mark(r, "skipped")}
                aria-label={`Pomiń: ${r.title}`}
                className={cn(BTN, "text-ink-2 hover:bg-[var(--chip-hover)] hover:text-foreground")}
              >
                Pomiń
              </button>
              <button
                type="button"
                onClick={() => mark(r, "done")}
                aria-label={`Zrobione: ${r.title}`}
                className={cn(BTN, "bg-card text-foreground shadow-sm hover:bg-anchor hover:text-anchor-foreground")}
              >
                <Check aria-hidden className="h-4 w-4" strokeWidth={2.4} />
                Zrobione
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

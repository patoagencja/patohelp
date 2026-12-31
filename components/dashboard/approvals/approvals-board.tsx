"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Film,
  Image as ImageIcon,
  Inbox,
  Monitor,
  MessageSquareText,
  RectangleVertical,
  Send,
  Smartphone,
  Square,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { decideCreative, withdrawCreative } from "@/app/(dashboard)/[clientSlug]/akceptacja/actions";
import { ApprovalMedia } from "@/components/dashboard/approvals/approval-media";
import { EmptyState } from "@/components/dashboard/empty-state";
import { useModalFocus } from "@/components/dashboard/use-modal-focus";
import { usePrefersReducedMotion } from "@/components/dashboard/use-reduced-motion";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Ping } from "@/components/ui/primitives";
import {
  COMMENT_MAX,
  PLACEMENT_LABEL,
  decidedHistory,
  formatBytes,
  groupByBatch,
  nextAfter,
  pendingQueue,
  projectsCount,
  type ApprovalItem,
  type ApprovalStatus,
  type Placement,
} from "@/lib/approvals/rules";
import { cn, formatDateWarsaw } from "@/lib/utils";

// Signed URLs change on every server render (a decision refreshes the page);
// keeping the first one per design stops every picture from reloading after
// each click. They live 2 h; past 90 min a fresh one takes over.
const URL_REUSE_MS = 90 * 60_000;

const PLACEMENT_ICON: Record<Placement, LucideIcon> = {
  meta_feed: Square,
  meta_stories: Smartphone,
  google_display: Monitor,
};

const FIELD =
  "w-full rounded-[16px] border border-transparent bg-chip px-4 py-3 text-[15px] leading-relaxed transition-[background-color,box-shadow] placeholder:text-ink-3 hover:bg-[var(--chip-hover)] focus-visible:border-line focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:focus-visible:bg-[var(--chip-hover)]";

function sameYear(iso: string): boolean {
  return formatDateWarsaw(iso, "yyyy") === formatDateWarsaw(new Date(), "yyyy");
}

/** "30 gru" (this year) or "30 gru 2025". */
function day(iso: string): string {
  return formatDateWarsaw(iso, sameYear(iso) ? "d MMM" : "d MMM yyyy");
}

/** "30 gru, 14:05" (this year) or "30 gru 2025". */
function moment(iso: string): string {
  return formatDateWarsaw(iso, sameYear(iso) ? "d MMM, HH:mm" : "d MMM yyyy");
}

function batchTitle(b: { batchName: string | null; createdAt: string }): string {
  return b.batchName ?? `Zestaw z ${day(b.createdAt)}`;
}

function Chip({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-chip px-3 text-[13px] text-ink-2 [&_svg]:h-3.5 [&_svg]:w-3.5">
      <Icon aria-hidden strokeWidth={1.9} />
      {children}
    </span>
  );
}

function StatusPill({ status }: { status: ApprovalStatus }) {
  if (status === "approved") {
    return (
      <Pill tone="positive">
        <Check aria-hidden strokeWidth={2.4} />
        Zaakceptowane
      </Pill>
    );
  }
  if (status === "changes_requested") {
    return (
      <Pill tone="warning">
        <MessageSquareText aria-hidden strokeWidth={2.2} />
        Poprawki
      </Pill>
    );
  }
  return (
    <Pill tone="neutral">
      <Clock aria-hidden strokeWidth={2.2} />
      Czeka
    </Pill>
  );
}

function MetaChips({ item }: { item: ApprovalItem }) {
  const PlacementIcon = item.placement ? PLACEMENT_ICON[item.placement] : RectangleVertical;
  return (
    <div className="flex flex-wrap gap-1.5">
      <Chip icon={PlacementIcon}>{item.placement ? PLACEMENT_LABEL[item.placement] : "Miejsce emisji dowolne"}</Chip>
      <Chip icon={item.kind === "video" ? Film : ImageIcon}>
        {item.kind === "video" ? "Film" : "Grafika"} · {formatBytes(item.sizeBytes)}
      </Chip>
      <Chip icon={Clock}>wysłane {day(item.createdAt)}</Chip>
    </div>
  );
}

function Caption({ text }: { text: string }) {
  return (
    <figure className="space-y-2">
      <figcaption className="kick">Tekst reklamy</figcaption>
      <blockquote className="max-h-60 overflow-y-auto whitespace-pre-line rounded-[18px] bg-chip px-4 py-3.5 text-[15px] leading-relaxed text-foreground">
        {text}
      </blockquote>
    </figure>
  );
}

// ---------------------------------------------------------------- decision

function DecisionPanel({
  item,
  clientSlug,
  onDecided,
}: {
  item: ApprovalItem;
  clientSlug: string;
  onDecided: (status: Exclude<ApprovalStatus, "pending">, comment: string | null) => void;
}) {
  const [mode, setMode] = useState<"idle" | "changes">("idle");
  const [comment, setComment] = useState("");
  const [busy, startTransition] = useTransition();
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (mode === "changes") areaRef.current?.focus();
  }, [mode]);

  const send = (decision: "approved" | "changes_requested") =>
    startTransition(async () => {
      const res = await decideCreative({ clientSlug, id: item.id, decision, comment: decision === "approved" ? "" : comment });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(decision === "approved" ? `Zaakceptowano „${item.title}”` : `Wysłano poprawki do „${item.title}”`, {
        description: res.notified ? "Agencja dostała powiadomienie." : "Agencja zobaczy to w panelu.",
      });
      onDecided(decision, decision === "approved" ? null : comment.trim());
    });

  if (mode === "changes") {
    const tooShort = comment.trim().length < 3;
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!tooShort) send("changes_requested");
        }}
      >
        <label htmlFor={`poprawki-${item.id}`} className="block text-sm font-medium">
          Co poprawić?
        </label>
        <textarea
          id={`poprawki-${item.id}`}
          ref={areaRef}
          rows={4}
          maxLength={COMMENT_MAX}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Np. większe logo, inny kolor tła, literówka w nagłówku…"
          className={cn(FIELD, "min-h-28 resize-y")}
          disabled={busy}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="pill" className="flex-1" disabled={busy || tooShort}>
            <Send aria-hidden />
            {busy ? "Wysyłam…" : "Wyślij poprawki"}
          </Button>
          <Button type="button" size="pill" variant="ghost" onClick={() => setMode("idle")} disabled={busy}>
            Anuluj
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Button size="pill" className="w-full" onClick={() => send("approved")} disabled={busy}>
          <Check aria-hidden strokeWidth={2.4} />
          {busy ? "Zapisuję…" : "Akceptuję"}
        </Button>
        <Button size="pill" variant="chip" className="w-full" onClick={() => setMode("changes")} disabled={busy}>
          <MessageSquareText aria-hidden />
          Poprawki
        </Button>
      </div>
      <p className="text-center text-xs leading-relaxed text-ink-3">
        Agencja dostanie powiadomienie od razu po Twojej decyzji.
      </p>
    </div>
  );
}

function AgencyStatus({
  item,
  clientSlug,
  onWithdrawn,
}: {
  item: ApprovalItem;
  clientSlug: string;
  onWithdrawn: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, startTransition] = useTransition();
  useEffect(() => setConfirm(false), [item.id]);

  const withdraw = () =>
    startTransition(async () => {
      const res = await withdrawCreative({ clientSlug, id: item.id });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Wycofano „${item.title}”`);
      onWithdrawn();
    });

  return (
    <div className="space-y-3 rounded-[22px] bg-chip p-4">
      <p className="flex items-center gap-2.5 text-[15px] font-medium">
        <Ping tone="amber" />
        Czeka na decyzję klienta
      </p>
      <p className="text-[13px] leading-relaxed text-ink-3">
        Klient widzi ten projekt w swojej zakładce „Do akceptacji”. Gdy zdecyduje, dostaniesz e-mail, a projekt
        przejdzie do historii.
      </p>
      {confirm ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="destructive" onClick={withdraw} disabled={busy}>
            <Undo2 aria-hidden />
            {busy ? "Wycofuję…" : "Tak, wycofaj"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>
            Zostaw
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="ghost" className="-ml-2 text-ink-2" onClick={() => setConfirm(true)}>
          <Undo2 aria-hidden />
          Wycofaj projekt
        </Button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- stage

function Stage({
  item,
  index,
  total,
  batchLabel,
  onPrev,
  onNext,
  children,
  stageRef,
}: {
  item: ApprovalItem;
  index: number;
  total: number;
  batchLabel: string;
  onPrev: () => void;
  onNext: () => void;
  children: React.ReactNode;
  stageRef: React.RefObject<HTMLElement>;
}) {
  return (
    <section
      ref={stageRef}
      aria-labelledby="akceptacja-podglad"
      className="glass scroll-mt-28 rounded-glass p-2 animate-rise sm:p-2.5"
      style={{ "--d": ".1s" } as React.CSSProperties}
    >
      <div className="grid gap-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(21rem,1fr)] lg:gap-2">
        <div className="relative flex min-h-[16rem] items-center justify-center overflow-hidden rounded-[26px] bg-chip p-3 sm:min-h-[22rem] sm:p-6 lg:min-h-[36rem] lg:p-8">
          <ApprovalMedia
            item={item}
            variant="stage"
            className="max-h-[48vh] rounded-[10px] shadow-raised sm:max-h-[56vh] lg:max-h-[min(70vh,42rem)]"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-5 px-3 pb-3 pt-4 sm:px-4 lg:py-6 lg:pl-5 lg:pr-5">
          <div className="flex items-center justify-between gap-3">
            <p className="kick min-w-0 truncate" title={batchLabel}>
              {batchLabel}
            </p>
            {total > 1 ? (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Poprzedni projekt"
                  className="grid h-9 w-9 place-items-center rounded-full bg-chip text-foreground transition-colors hover:bg-[var(--chip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                </button>
                <span className="min-w-[3.25rem] text-center text-[13px] tabular-nums text-ink-2" aria-live="polite">
                  {index + 1} z {total}
                </span>
                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Następny projekt"
                  className="grid h-9 w-9 place-items-center rounded-full bg-chip text-foreground transition-colors hover:bg-[var(--chip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ) : null}
          </div>
          <div className="space-y-3">
            <h2
              id="akceptacja-podglad"
              className="text-pretty text-[1.5rem] font-medium leading-tight tracking-[-0.03em] sm:text-[1.75rem]"
            >
              {item.title}
            </h2>
            <MetaChips item={item} />
          </div>
          {item.caption ? <Caption text={item.caption} /> : null}
          {/* Right under what is being decided on, not pinned far below it. */}
          <div className="border-t border-line pt-5">{children}</div>
        </div>
      </div>
    </section>
  );
}

// -------------------------------------------------------------- queue grid

function QueueGrid({
  items,
  selectedId,
  onPick,
  isAgency,
}: {
  items: ApprovalItem[];
  selectedId: string | null;
  onPick: (id: string) => void;
  isAgency: boolean;
}) {
  const batches = groupByBatch(items);
  return (
    <section aria-labelledby="akceptacja-kolejka" className="space-y-4">
      <div className="space-y-1">
        <h2 id="akceptacja-kolejka" className="text-section-title">
          W kolejce · {items.length}
        </h2>
        <p className="text-sm text-ink-3">
          {isAgency
            ? "Projekty, które klient ma jeszcze do obejrzenia."
            : "Kliknij projekt, żeby obejrzeć go w dużym podglądzie."}
        </p>
      </div>
      <div className="glass space-y-7 rounded-card p-4 sm:p-6">
        {batches.map((b) => (
          <div key={b.batchId} className="space-y-3">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h3 className="text-[15px] font-medium tracking-[-0.01em]">{batchTitle(b)}</h3>
              <span className="text-[13px] text-ink-3">
                {projectsCount(b.items.length)} · wysłane {day(b.createdAt)}
              </span>
            </div>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
              {b.items.map((i) => {
                const on = i.id === selectedId;
                return (
                  <li key={i.id} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onPick(i.id)}
                      aria-pressed={on}
                      className="group block w-full rounded-[22px] text-left focus-visible:outline-none"
                    >
                      <span
                        className={cn(
                          "relative block aspect-square overflow-hidden rounded-[20px] bg-chip ring-offset-[3px] ring-offset-background transition-[box-shadow,transform] duration-200 group-focus-visible:ring-2 group-focus-visible:ring-ring motion-safe:group-active:scale-[0.98]",
                          on ? "ring-2 ring-anchor" : "group-hover:shadow-raised"
                        )}
                      >
                        <ApprovalMedia item={i} variant="thumb" />
                      </span>
                      <span className={cn("mt-2 block truncate text-sm", on ? "font-semibold" : "font-medium")}>
                        {i.title}
                      </span>
                      <span className={cn("block truncate text-xs", on ? "font-medium text-foreground" : "text-ink-3")}>
                        {on
                          ? "Oglądasz teraz"
                          : i.placement
                            ? PLACEMENT_LABEL[i.placement]
                            : i.kind === "video"
                              ? "Film"
                              : "Grafika"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// ----------------------------------------------------------------- history

function History({ items, onOpen }: { items: ApprovalItem[]; onOpen: (id: string) => void }) {
  return (
    <section aria-labelledby="akceptacja-historia" className="space-y-4">
      <div className="space-y-1">
        <h2 id="akceptacja-historia" className="text-section-title">
          Historia
        </h2>
        <p className="text-sm text-ink-3">Zaakceptowane projekty i te odesłane do poprawki.</p>
      </div>
      <ul className="glass divide-y divide-line overflow-hidden rounded-card">
        {items.map((i) => (
          <li key={i.id}>
            <button
              type="button"
              onClick={() => onOpen(i.id)}
              className="block w-full px-4 py-4 text-left transition-colors hover:bg-chip focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-6"
            >
              <span className="flex items-start gap-4">
                <span className="h-16 w-16 shrink-0 overflow-hidden rounded-[16px] bg-chip sm:h-[72px] sm:w-[72px]">
                  <ApprovalMedia item={i} variant="thumb" />
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="min-w-0 truncate text-[15px] font-medium">{i.title}</span>
                    <StatusPill status={i.status} />
                  </span>
                  <span className="block truncate text-[13px] text-ink-3">
                    {[i.batchName, i.placement ? PLACEMENT_LABEL[i.placement] : i.kind === "video" ? "Film" : "Grafika"]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <span className="block text-xs text-ink-3">
                    {[i.decidedBy, i.decidedAt ? moment(i.decidedAt) : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
              </span>
              {/* Full width on phones (a narrow column wraps a sentence into
                  five lines); under the text column from sm up. */}
              {i.comment ? (
                <span className="mt-3 block line-clamp-4 whitespace-pre-line rounded-[14px] bg-chip px-3.5 py-2.5 text-sm leading-relaxed text-ink-2 sm:ml-[88px] sm:mr-8">
                  {i.comment}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PreviewDialog({ item, onClose }: { item: ApprovalItem; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModalFocus(panelRef, true, onClose, closeRef);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 !m-0 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="akceptacja-dialog-tytul"
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-[28px] bg-background shadow-raised animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none sm:rounded-glass"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Zamknij"
          className="glass-tip absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-[18px] w-[18px]" aria-hidden />
        </button>
        <div className="grid min-h-0 overflow-y-auto md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="flex min-h-[14rem] items-center justify-center bg-chip p-4 sm:p-6">
            <ApprovalMedia item={item} variant="stage" className="max-h-[52vh] rounded-[10px] md:max-h-[74vh]" />
          </div>
          <div className="space-y-5 p-5 sm:p-7">
            <div className="space-y-3 pr-10">
              <StatusPill status={item.status} />
              <h2 id="akceptacja-dialog-tytul" className="text-[1.375rem] font-medium leading-tight tracking-[-0.03em]">
                {item.title}
              </h2>
              {item.batchName ? <p className="kick">{item.batchName}</p> : null}
            </div>
            <MetaChips item={item} />
            {item.caption ? <Caption text={item.caption} /> : null}
            {item.comment ? (
              <figure className="space-y-2">
                <figcaption className="kick">{item.status === "changes_requested" ? "Co poprawić" : "Uwagi"}</figcaption>
                <blockquote className="whitespace-pre-line rounded-[18px] border-l-[3px] border-warning-fill bg-chip px-4 py-3.5 text-[15px] leading-relaxed">
                  {item.comment}
                </blockquote>
              </figure>
            ) : null}
            {item.decidedAt ? (
              <p className="text-[13px] text-ink-3">
                Decyzja: {[item.decidedBy, moment(item.decidedAt)].filter(Boolean).join(" · ")}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- board

type Override = Pick<ApprovalItem, "status" | "comment" | "decidedAt" | "decidedBy">;

/**
 * The "Do akceptacji" tab below the header: the design under review in a
 * big preview with the decision next to it, the rest of the queue grouped
 * by zestaw, and the history. A decision shows at once (and the next design
 * slides in); the server's refreshed list then confirms it.
 */
export function ApprovalsBoard({
  clientSlug,
  items,
  isAgency,
}: {
  clientSlug: string;
  items: ApprovalItem[];
  isAgency: boolean;
}) {
  const router = useRouter();
  const reduced = usePrefersReducedMotion();
  const stageRef = useRef<HTMLElement>(null);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const urls = useRef(new Map<string, { url: string; at: number }>());

  const merged = useMemo(() => {
    const now = Date.now();
    return items
      .filter((i) => !removed.has(i.id))
      .map((i) => {
        let url = i.url;
        const seen = urls.current.get(i.id);
        if (url && seen && now - seen.at < URL_REUSE_MS) url = seen.url;
        else if (url) urls.current.set(i.id, { url, at: now });
        const o = overrides[i.id];
        return { ...i, url, ...(o && i.status === "pending" ? o : {}) };
      });
  }, [items, overrides, removed]);

  const queue = useMemo(() => pendingQueue(merged), [merged]);
  const history = useMemo(() => decidedHistory(merged), [merged]);
  const index = Math.max(
    0,
    queue.findIndex((i) => i.id === selectedId)
  );
  const current = queue[index] ?? null;
  const preview = previewId ? merged.find((i) => i.id === previewId) ?? null : null;

  const pick = useCallback(
    (id: string) => {
      setSelectedId(id);
      const el = stageRef.current;
      if (el && el.getBoundingClientRect().top < 0) {
        el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      }
    },
    [reduced]
  );

  const step = (d: number) => {
    if (!queue.length) return;
    setSelectedId(queue[(index + d + queue.length) % queue.length].id);
  };

  if (!merged.length) {
    return (
      <EmptyState
        icon={Inbox}
        title={isAgency ? "Nie wysłano jeszcze żadnych projektów" : "Nic nie czeka na akceptację"}
        description={
          isAgency
            ? "Dodaj pliki powyżej - klient zobaczy je tutaj i odpowie jednym kliknięciem."
            : "Gdy agencja przygotuje nowe projekty reklam, pojawią się tutaj do obejrzenia."
        }
      />
    );
  }

  const batchOf = current ? groupByBatch(queue).find((b) => b.batchId === current.batchId) : null;

  return (
    <div className="space-y-10">
      {current ? (
        <Stage
          item={current}
          index={index}
          total={queue.length}
          batchLabel={batchOf ? batchTitle(batchOf) : ""}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          stageRef={stageRef}
        >
          {isAgency ? (
            <AgencyStatus
              key={current.id}
              item={current}
              clientSlug={clientSlug}
              onWithdrawn={() => {
                setSelectedId(nextAfter(queue, current.id));
                setRemoved((r) => new Set(r).add(current.id));
                router.refresh();
              }}
            />
          ) : (
            <DecisionPanel
              key={current.id}
              item={current}
              clientSlug={clientSlug}
              onDecided={(status, comment) => {
                setSelectedId(nextAfter(queue, current.id));
                setOverrides((o) => ({
                  ...o,
                  [current.id]: { status, comment, decidedAt: new Date().toISOString(), decidedBy: null },
                }));
              }}
            />
          )}
        </Stage>
      ) : (
        <div
          className="glass flex flex-col items-center gap-3 rounded-glass px-6 py-12 text-center animate-rise sm:py-14"
          style={{ "--d": ".1s" } as React.CSSProperties}
        >
          <span aria-hidden className="grid h-14 w-14 place-items-center rounded-[18px] bg-lime-soft text-lime-foreground">
            <CircleCheck className="h-6 w-6" strokeWidth={1.9} />
          </span>
          <p className="text-lg font-medium tracking-[-0.02em]">Wszystko przejrzane</p>
          <p className="max-w-[26rem] text-balance text-sm leading-relaxed text-ink-3">
            {isAgency
              ? "Klient odpowiedział na wszystkie projekty. Jego uwagi znajdziesz w historii poniżej."
              : "Nic nie czeka na Twoją decyzję. Nowe projekty od agencji pojawią się tutaj."}
          </p>
        </div>
      )}

      {queue.length > 1 ? (
        <QueueGrid items={queue} selectedId={current?.id ?? null} onPick={pick} isAgency={isAgency} />
      ) : null}

      {history.length ? <History items={history} onOpen={setPreviewId} /> : null}

      {preview ? <PreviewDialog item={preview} onClose={() => setPreviewId(null)} /> : null}
    </div>
  );
}

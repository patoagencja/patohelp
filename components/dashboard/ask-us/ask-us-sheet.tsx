"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  BellRing,
  CalendarDays,
  Check,
  ChartLine,
  Gauge,
  Loader2,
  MapPin,
  Megaphone,
  Send,
  X,
  type LucideIcon,
} from "lucide-react";

import { askQuestion, listMyQuestions, type AskResult } from "@/app/(dashboard)/[clientSlug]/ask-actions";
import type { AskUsTab } from "@/components/dashboard/ask-us/bridge";
import { askedAt } from "@/components/dashboard/ask-us/format";
import { brandPortalHost } from "@/components/dashboard/portal-host";
import { useModalFocus } from "@/components/dashboard/use-modal-focus";
import { Button } from "@/components/ui/button";
import { SegmentedTrack, segmentedItem, segmentedTrack } from "@/components/ui/segmented";
import type { MyQuestion } from "@/lib/ask-us/load";
import {
  QUESTION_MAX,
  STATUS_LABEL,
  pageLabel,
  placeholderFor,
  plQuestions,
  rangeText,
  targetLabel,
  validateQuestion,
  type AskContext,
  type CardKind,
} from "@/lib/ask-us/rules";
import { RANGE_LABELS } from "@/lib/dashboard/ranges";
import { cn } from "@/lib/utils";

const PRESETS = RANGE_LABELS as Readonly<Record<string, string>>;
const OFFLINE: AskResult = { ok: false, error: "Brak połączenia z serwerem. Spróbuj ponownie." };
const FIELD =
  "w-full rounded-[16px] border border-transparent bg-muted px-4 py-3 text-[15px] leading-relaxed transition-[background-color,box-shadow] placeholder:text-ink-3 hover:bg-secondary focus-visible:border-hairline focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-negative/60 disabled:opacity-60 dark:focus-visible:bg-muted";

const CARD_ICON: Record<CardKind, LucideIcon | null> = {
  kpi: Gauge,
  chart: ChartLine,
  campaign: Megaphone,
  alert: BellRing,
  page: null,
};


type ListState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; items: MyQuestion[] }
  | { state: "error"; error: string };

/**
 * The "Zapytaj nas" sheet: the question box with what it is about already
 * attached (page, card, date range), the "Wysłane" state, and "Twoje
 * pytania". A bottom sheet on phones; a panel on the right on wider
 * screens, so the card being asked about stays in view.
 */
export function AskUsSheet({
  clientSlug,
  context,
  initialTab,
  count,
  onAsked,
  onClose,
}: {
  clientSlug: string;
  context: AskContext;
  initialTab: AskUsTab;
  /** Questions asked so far (the tab's number). */
  count: number;
  onAsked: () => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<AskUsTab>(initialTab);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ question: string; remaining: number } | null>(null);
  const [list, setList] = useState<ListState>({ state: "idle" });
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const working = pending || busy;

  const close = () => {
    if (!working) onClose();
  };
  useModalFocus(panelRef, true, close, initialTab === "ask" ? textRef : closeRef);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // "Twoje pytania" loads when first shown (and again after a new question).
  useEffect(() => {
    if (tab !== "list" || list.state !== "idle") return;
    setList({ state: "loading" });
    listMyQuestions({ clientSlug })
      .then((res) => setList(res.ok ? { state: "ready", items: res.items } : { state: "error", error: res.error }))
      .catch(() => setList({ state: "error", error: "Brak połączenia z serwerem. Spróbuj ponownie." }));
  }, [tab, list.state, clientSlug]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (working) return;
    const local = validateQuestion(text);
    if (!local.ok) {
      setError(local.error);
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    startTransition(async () => {
      const res = await askQuestion({ clientSlug, question: local.value, context: { ...context } }).catch(() => OFFLINE);
      setBusy(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSent({ question: local.value, remaining: res.remaining });
      setText("");
      setList({ state: "idle" });
      onAsked();
    });
  };

  const askAnother = () => {
    setSent(null);
    setError(null);
    setTab("ask");
    // After the form is back on screen.
    setTimeout(() => textRef.current?.focus(), 0);
  };

  const chips = contextChips(context);
  const titleId = "zapytaj-nas-tytul";
  const showTabs = count > 0 || tab === "list";
  // A stray click beside the sheet must not throw away what was typed;
  // Escape and the X still close it.
  const dirty = text.trim().length > 0;

  return createPortal(
    <div
      // A light dim and no blur: the card being asked about stays readable
      // beside the panel.
      className="fixed inset-0 z-50 !m-0 flex items-end justify-center bg-black/30 sm:items-start sm:justify-end sm:p-3 print:hidden"
      onClick={dirty ? undefined : close}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[28px] bg-background shadow-raised animate-in fade-in-0 slide-in-from-bottom-6 duration-200 motion-reduce:animate-none sm:max-h-[calc(100dvh-1.5rem)] sm:w-[26rem] sm:rounded-glass sm:slide-in-from-bottom-0 sm:slide-in-from-right-6"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={close}
          aria-label="Zamknij"
          className="absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-full text-ink-2 transition-colors hover:bg-chip hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-[18px] w-[18px]" aria-hidden />
        </button>

        <div className="space-y-1.5 px-5 pb-4 pt-6 pr-16 sm:px-7 sm:pt-7">
          <p className="kick">Pytanie do agencji</p>
          <h2 id={titleId} className="text-[1.375rem] font-medium leading-tight tracking-[-0.03em]">
            Zapytaj nas
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Odpisze Twój opiekun z agencji - najczęściej w ciągu dnia roboczego.
          </p>
        </div>

        {showTabs ? (
          <div className="px-5 pb-1 sm:px-7">
            <SegmentedTrack role="group" aria-label="Widok" className={cn(segmentedTrack, "w-full")}>
              <button
                type="button"
                aria-pressed={tab === "ask"}
                onClick={() => setTab("ask")}
                className={segmentedItem(tab === "ask", "min-h-10 flex-1 justify-center px-3")}
              >
                Nowe pytanie
              </button>
              <button
                type="button"
                aria-pressed={tab === "list"}
                onClick={() => setTab("list")}
                className={segmentedItem(tab === "list", "min-h-10 flex-1 justify-center gap-1.5 px-3")}
              >
                Twoje pytania
                <span className="tabular-nums opacity-60">{count}</span>
              </button>
            </SegmentedTrack>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-4 sm:px-7">
          {tab === "list" ? (
            <QuestionList list={list} onRetry={() => setList({ state: "idle" })} onAsk={askAnother} />
          ) : sent ? (
            <SentState sent={sent} onAnother={askAnother} onList={() => setTab("list")} onClose={onClose} />
          ) : (
            <form onSubmit={submit} noValidate className="space-y-5">
              <div className="space-y-2">
                <p className="text-[13px] text-ink-3">Dołączymy do pytania:</p>
                <ul className="flex flex-wrap gap-1.5" aria-label="Czego dotyczy pytanie">
                  {chips.map((c) => (
                    <li
                      key={c.text}
                      className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-chip px-3 py-1 text-[13px] font-medium text-foreground"
                    >
                      <c.icon className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
                      <span className="min-w-0 truncate">{c.text}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor="zapytaj-nas-pytanie" className="text-sm font-medium">
                    Twoje pytanie
                  </label>
                  {text.length > QUESTION_MAX - 200 ? (
                    <span className="text-[12px] tabular-nums text-ink-3">
                      {text.length}/{QUESTION_MAX}
                    </span>
                  ) : null}
                </div>
                <textarea
                  ref={textRef}
                  id="zapytaj-nas-pytanie"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    if (error) setError(null);
                  }}
                  onKeyDown={(e) => {
                    // ⌘/Ctrl+Enter sends, as in most mail and chat apps.
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
                  }}
                  maxLength={QUESTION_MAX}
                  rows={5}
                  placeholder={placeholderFor(context.card)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "zapytaj-nas-blad" : undefined}
                  disabled={working}
                  className={cn(FIELD, "min-h-[8.5rem] resize-y")}
                />
                {error ? (
                  <p id="zapytaj-nas-blad" role="alert" className="text-[13px] font-medium leading-snug text-negative">
                    {error}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[12.5px] leading-snug text-ink-3">Do 10 pytań dziennie.</p>
                <Button type="submit" size="pill" disabled={working} className="gap-2">
                  {working ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden />
                  )}
                  {working ? "Wysyłam…" : "Wyślij pytanie"}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>,
    brandPortalHost()
  );
}

function contextChips(ctx: AskContext): { icon: LucideIcon; text: string }[] {
  const out: { icon: LucideIcon; text: string }[] = [{ icon: MapPin, text: pageLabel(ctx.page) }];
  const icon = CARD_ICON[ctx.card];
  if (icon && ctx.label) out.push({ icon, text: targetLabel(ctx) });
  const range = rangeText(ctx.range, PRESETS);
  if (range) out.push({ icon: CalendarDays, text: range });
  return out;
}

function SentState({
  sent,
  onAnother,
  onList,
  onClose,
}: {
  sent: { question: string; remaining: number };
  onAnother: () => void;
  onList: () => void;
  onClose: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Screen readers hear the result; keyboard focus lands on it.
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <div className="space-y-5 pt-2 animate-in fade-in-0 zoom-in-95 duration-200 motion-reduce:animate-none">
      <div className="flex items-start gap-4">
        <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-positive-soft text-positive">
          <Check className="h-6 w-6" strokeWidth={2.4} />
        </span>
        <div className="min-w-0 space-y-1 pt-0.5">
          <h3 ref={headingRef} tabIndex={-1} role="status" className="text-lg font-semibold tracking-[-0.01em] outline-none">
            Wysłane
          </h3>
          <p className="text-[15px] leading-relaxed text-ink-2">Odpiszemy najczęściej w ciągu dnia roboczego.</p>
        </div>
      </div>
      <blockquote className="whitespace-pre-line break-words rounded-[18px] bg-chip px-4 py-3.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
        {sent.question}
      </blockquote>
      {sent.remaining <= 3 ? (
        <p className="text-[13px] text-ink-3">
          {sent.remaining > 0
            ? `Dziś możesz zadać jeszcze ${plQuestions(sent.remaining)}.`
            : "To było ostatnie pytanie na dziś - kolejne jutro."}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="pill" onClick={onClose}>
          Gotowe
        </Button>
        {sent.remaining > 0 ? (
          <Button type="button" size="pill" variant="chip" onClick={onAnother}>
            Zadaj kolejne
          </Button>
        ) : null}
        <Button type="button" size="pill" variant="ghost" onClick={onList}>
          Twoje pytania
        </Button>
      </div>
    </div>
  );
}

function QuestionList({ list, onRetry, onAsk }: { list: ListState; onRetry: () => void; onAsk: () => void }) {
  if (list.state === "idle" || list.state === "loading") {
    return (
      <ul aria-busy="true" aria-label="Wczytuję pytania" className="space-y-3">
        {[0, 1, 2].map((i) => (
          <li key={i} className="h-[92px] animate-pulse rounded-[20px] bg-chip motion-reduce:animate-none" />
        ))}
      </ul>
    );
  }
  if (list.state === "error") {
    return (
      <div className="space-y-3 rounded-[20px] bg-chip p-4 text-sm">
        <p role="alert">{list.error}</p>
        <Button type="button" size="sm" variant="chip" onClick={onRetry}>
          Spróbuj ponownie
        </Button>
      </div>
    );
  }
  if (!list.items.length) {
    return (
      <div className="space-y-3 rounded-[20px] bg-chip p-5 text-sm leading-relaxed text-ink-2">
        <p>Tu zobaczysz swoje pytania i to, czy już odpisaliśmy.</p>
        <Button type="button" size="sm" variant="chip" className="bg-background" onClick={onAsk}>
          Zadaj pytanie
        </Button>
      </div>
    );
  }
  return (
    <ul className="space-y-3">
      {list.items.map((q) => {
        const answered = q.status === "answered";
        return (
          <li key={q.id} className="rounded-[20px] bg-chip p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 text-[12.5px] font-semibold",
                  answered ? "text-positive" : "text-warning"
                )}
              >
                {answered ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden />
                ) : (
                  <span aria-hidden className="h-2 w-2 rounded-full bg-warning-fill" />
                )}
                {STATUS_LABEL[q.status]}
              </span>
              <time dateTime={q.createdAt} className="text-[12px] tabular-nums text-ink-3">
                {askedAt(q.createdAt)}
              </time>
            </div>
            <p className="mt-2 line-clamp-4 whitespace-pre-line break-words text-[15px] leading-snug [overflow-wrap:anywhere]">
              {q.question}
            </p>
            <p className="mt-1.5 truncate text-[12.5px] text-ink-3" title={q.where}>
              {q.where}
            </p>
            {answered && q.agencyNote ? (
              <div className="mt-3 rounded-[14px] bg-background/70 px-3.5 py-2.5 text-sm leading-relaxed">
                <span className="kick mr-1.5 text-[10.5px]">Od nas</span>
                <span className="whitespace-pre-line break-words">{q.agencyNote}</span>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

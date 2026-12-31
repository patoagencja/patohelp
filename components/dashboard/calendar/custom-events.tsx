"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { DatabaseZap, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import {
  createCustomEvent,
  deleteCustomEvent,
  updateCustomEvent,
  type CustomEventResult,
} from "@/app/(dashboard)/[clientSlug]/kalendarz/actions";
import { useModalFocus } from "@/components/dashboard/use-modal-focus";
import { Button } from "@/components/ui/button";
import {
  CUSTOM_EVENTS_MIGRATION,
  NAME_MAX,
  NOTE_MAX,
  SIZE_OPTIONS,
  validateCustomEvent,
  type CustomEvent,
  type Field,
} from "@/lib/calendar/custom";
import type { EventSize } from "@/lib/calendar/events";
import { cn } from "@/lib/utils";

const FIELD =
  "w-full rounded-[14px] border border-transparent bg-muted px-3.5 text-[15px] transition-[background-color,box-shadow] placeholder:text-ink-3 hover:bg-secondary focus-visible:border-hairline focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-negative/60 disabled:opacity-60 dark:focus-visible:bg-muted";

const OFFLINE: CustomEventResult = { ok: false, error: "Brak połączenia z serwerem. Spróbuj ponownie." };

/**
 * The agency's control in the Kalendarz header: "Dodaj wydarzenie", or -
 * before migration 0051 - a calm note instead, so nothing invites a click
 * that can only fail. Clients never get this component.
 */
export function CustomEventsHeaderAction({
  clientSlug,
  today,
  state,
}: {
  clientSlug: string;
  today: string;
  state: "ok" | "missing" | "failed";
}) {
  const [open, setOpen] = useState(false);
  if (state !== "ok") {
    return (
      <p
        className="flex max-w-sm items-start gap-2.5 rounded-[16px] bg-chip px-3.5 py-2.5 text-sm text-ink-2"
        title={state === "missing" ? `Migracja ${CUSTOM_EVENTS_MIGRATION}` : undefined}
      >
        <DatabaseZap className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
        <span>
          {state === "missing" ? (
            <>
              Własne wydarzenia wymagają aktualizacji bazy
              <span className="block text-[13px] text-ink-3">migracja {CUSTOM_EVENTS_MIGRATION}</span>
            </>
          ) : (
            <>
              Nie udało się wczytać własnych wydarzeń
              <span className="block text-[13px] text-ink-3">Odśwież stronę za chwilę.</span>
            </>
          )}
        </span>
      </p>
    );
  }
  return (
    <>
      <Button size="pill" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Dodaj wydarzenie
      </Button>
      {open ? <CustomEventDialog clientSlug={clientSlug} today={today} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** "Edytuj" on a custom event's card (agency only). */
export function CustomEventEditButton({
  clientSlug,
  today,
  event,
  compact = false,
}: {
  clientSlug: string;
  today: string;
  event: CustomEvent;
  /** Icon only, for the one-line list further out in the year. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {compact ? (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen(true)}
          aria-label={`Edytuj: ${event.name}`}
          className="text-ink-2"
        >
          <Pencil aria-hidden />
        </Button>
      ) : (
        <Button variant="chip" size="sm" onClick={() => setOpen(true)} aria-label={`Edytuj: ${event.name}`}>
          <Pencil aria-hidden />
          Edytuj
        </Button>
      )}
      {open ? (
        <CustomEventDialog clientSlug={clientSlug} today={today} event={event} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

type FormState = { name: string; start: string; end: string; size: EventSize; note: string; url: string };

function initialForm(event?: CustomEvent): FormState {
  if (!event) return { name: "", start: "", end: "", size: "srednie", note: "", url: "" };
  return {
    name: event.name,
    start: event.start,
    // A one-day event opens with "Do" empty, the way it was entered.
    end: event.end === event.start ? "" : event.end,
    size: event.size,
    note: event.note ?? "",
    url: event.url ?? "",
  };
}

/**
 * Add or edit one event in a sheet (bottom sheet on phones, centred panel
 * from sm up). The rules run here first for instant feedback and again in
 * the Server Action, which is the one that counts.
 */
function CustomEventDialog({
  clientSlug,
  today,
  event,
  onClose,
}: {
  clientSlug: string;
  today: string;
  event?: CustomEvent;
  onClose: () => void;
}) {
  const router = useRouter();
  const panelRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<FormState>(() => initialForm(event));
  const [error, setError] = useState<{ message: string; field?: Field } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  // Both: the transition covers the refresh, `busy` the server call itself.
  const working = pending || busy !== null;

  const close = () => {
    if (!working) onClose();
  };
  useModalFocus(panelRef, true, close, nameRef);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (error?.field === key || (error && !error.field)) setError(null);
  };

  const focusField = (field?: Field) => {
    if (!field) return;
    const el = panelRef.current?.querySelector<HTMLElement>(`[data-field="${field}"]`);
    el?.focus();
  };

  const finish = (res: CustomEventResult, success: string) => {
    if (!res.ok) {
      setError({ message: res.error, field: res.field });
      focusField(res.field);
      return;
    }
    toast.success(success);
    onClose();
    router.refresh();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (working) return;
    const draft = { ...form };
    const local = validateCustomEvent(draft, today);
    if (!local.ok) {
      setError({ message: local.error, field: local.field });
      focusField(local.field);
      return;
    }
    setBusy("save");
    startTransition(async () => {
      const res = event
        ? await updateCustomEvent({ clientSlug, id: event.id, event: draft }).catch(() => OFFLINE)
        : await createCustomEvent({ clientSlug, event: draft }).catch(() => OFFLINE);
      finish(res, event ? "Zapisano zmiany" : "Dodano wydarzenie do kalendarza");
      setBusy(null);
    });
  };

  const remove = () => {
    if (!event || working) return;
    setBusy("delete");
    startTransition(async () => {
      const res = await deleteCustomEvent({ clientSlug, id: event.id }).catch(() => OFFLINE);
      finish(res, "Usunięto wydarzenie");
      setBusy(null);
    });
  };

  const invalid = (field: Field) => (error?.field === field ? true : undefined);
  const errId = (field: Field) => `kal-wlasne-blad-${field}`;
  const describedBy = (field: Field, hint?: string) =>
    [error?.field === field ? errId(field) : null, hint].filter(Boolean).join(" ") || undefined;
  // Right under the field it belongs to: on a phone the sheet scrolls, and
  // a message at the bottom would sit out of sight of the field it explains.
  const fieldError = (field: Field) =>
    error?.field === field ? (
      <p id={errId(field)} role="alert" className="text-[13px] font-medium leading-snug text-negative">
        {error.message}
      </p>
    ) : null;
  const selected = SIZE_OPTIONS.find((o) => o.id === form.size);
  const titleId = "kal-wlasne-tytul";
  // A stray click beside the sheet must not throw away what was typed;
  // Escape and the X still close it.
  const dirty = JSON.stringify(form) !== JSON.stringify(initialForm(event));

  return createPortal(
    <div
      className="fixed inset-0 z-50 !m-0 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4 print:hidden"
      onClick={dirty ? undefined : close}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] bg-background shadow-raised animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none sm:rounded-glass"
      >
        <button
          type="button"
          onClick={close}
          aria-label="Zamknij"
          className="absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-full text-ink-2 transition-colors hover:bg-chip hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-[18px] w-[18px]" aria-hidden />
        </button>

        <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
          <div className="min-h-0 space-y-5 overflow-y-auto px-5 pb-5 pt-6 sm:px-7 sm:pt-7">
            <div className="space-y-1.5 pr-10">
              <p className="kick">Własne wydarzenie</p>
              <h2 id={titleId} className="text-[1.375rem] font-medium leading-tight tracking-[-0.03em]">
                {event ? "Edytuj wydarzenie" : "Nowe wydarzenie klienta"}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Premiera, wyprzedaż, targi, dzień otwarty. Klient zobaczy je w kalendarzu z fazami przygotowań jak
                inne okazje.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="kal-wlasne-nazwa" className="text-sm font-medium">
                Nazwa
              </label>
              <input
                ref={nameRef}
                id="kal-wlasne-nazwa"
                data-field="name"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                maxLength={NAME_MAX}
                placeholder="np. Dni otwarte w salonie"
                autoComplete="off"
                aria-invalid={invalid("name")}
                aria-describedby={describedBy("name")}
                className={cn(FIELD, "h-11")}
              />
              {fieldError("name")}
            </div>

            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-sm font-medium">Termin</legend>
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0 space-y-1">
                  <label htmlFor="kal-wlasne-od" className="text-[13px] text-muted-foreground">
                    Od
                  </label>
                  <input
                    id="kal-wlasne-od"
                    type="date"
                    data-field="start"
                    value={form.start}
                    onChange={(e) => set("start", e.target.value)}
                    aria-invalid={invalid("start")}
                    aria-describedby={describedBy("start")}
                    className={cn(FIELD, "h-11 min-w-0 tabular-nums")}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <label htmlFor="kal-wlasne-do" className="text-[13px] text-muted-foreground">
                    Do <span className="text-ink-3">(opcjonalnie)</span>
                  </label>
                  <input
                    id="kal-wlasne-do"
                    type="date"
                    data-field="end"
                    value={form.end}
                    min={form.start || undefined}
                    onChange={(e) => set("end", e.target.value)}
                    aria-invalid={invalid("end")}
                    aria-describedby={describedBy("end", "kal-wlasne-do-hint")}
                    className={cn(FIELD, "h-11 min-w-0 tabular-nums")}
                  />
                </div>
              </div>
              {fieldError("start")}
              {fieldError("end")}
              <p id="kal-wlasne-do-hint" className="text-[13px] text-ink-3">
                Jednodniowe? Zostaw „Do” puste.
              </p>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="mb-1.5 text-sm font-medium">Wielkość</legend>
              <div className="grid grid-cols-3 gap-2">
                {SIZE_OPTIONS.map((o) => {
                  const on = form.size === o.id;
                  return (
                    <label
                      key={o.id}
                      className={cn(
                        "relative flex min-h-[64px] cursor-pointer flex-col justify-center rounded-[16px] px-3 py-2.5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                        on ? "bg-anchor text-anchor-foreground" : "bg-chip text-foreground hover:bg-[var(--chip-hover)]"
                      )}
                    >
                      <input
                        type="radio"
                        name="kal-wlasne-wielkosc"
                        value={o.id}
                        checked={on}
                        onChange={() => set("size", o.id)}
                        data-field={on ? "size" : undefined}
                        className="sr-only"
                      />
                      <span className="text-[15px] font-medium">{o.label}</span>
                      <span className={cn("text-[12px] leading-snug", on ? "opacity-75" : "text-muted-foreground")}>
                        {o.prepWeeks} tyg.
                      </span>
                    </label>
                  );
                })}
              </div>
              {fieldError("size")}
              {selected ? (
                <p className="text-[13px] leading-relaxed text-ink-3">
                  Przygotowania zaczynamy {selected.prepWeeks} tyg. przed startem. Np. {selected.examples}.
                </p>
              ) : null}
            </fieldset>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <label htmlFor="kal-wlasne-notatka" className="text-sm font-medium">
                  Notatka <span className="font-normal text-ink-3">(opcjonalnie)</span>
                </label>
                {form.note.length > NOTE_MAX - 100 ? (
                  <span className="text-[12px] tabular-nums text-ink-3">
                    {form.note.length}/{NOTE_MAX}
                  </span>
                ) : null}
              </div>
              <textarea
                id="kal-wlasne-notatka"
                data-field="note"
                value={form.note}
                onChange={(e) => set("note", e.target.value)}
                maxLength={NOTE_MAX}
                rows={3}
                placeholder="Jedno zdanie: co się dzieje i na czym nam zależy."
                aria-invalid={invalid("note")}
                aria-describedby={describedBy("note")}
                className={cn(FIELD, "resize-y py-2.5 leading-relaxed")}
              />
              {fieldError("note")}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="kal-wlasne-link" className="text-sm font-medium">
                Link <span className="font-normal text-ink-3">(opcjonalnie)</span>
              </label>
              <input
                id="kal-wlasne-link"
                type="url"
                inputMode="url"
                data-field="url"
                value={form.url}
                onChange={(e) => set("url", e.target.value)}
                placeholder="https://"
                autoComplete="off"
                aria-invalid={invalid("url")}
                aria-describedby={describedBy("url")}
                className={cn(FIELD, "h-11")}
              />
              {fieldError("url")}
            </div>
          </div>

          {/* Errors that belong to no field (session, network, database) sit
              by the buttons, which stay in view however far the sheet scrolls. */}
          {error && !error.field ? (
            <p role="alert" className="mx-5 mt-3 rounded-[14px] bg-negative-soft px-3.5 py-2.5 text-sm text-foreground sm:mx-7">
              {error.message}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4 sm:px-7">
            {event ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-ink-2">Usunąć to wydarzenie?</span>
                  <Button type="button" variant="destructive" size="sm" onClick={remove} disabled={working}>
                    {busy === "delete" ? <Loader2 className="animate-spin" aria-hidden /> : null}
                    Usuń
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={working}>
                    Nie
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(true)}
                  disabled={working}
                  className="-ml-2 text-ink-2"
                >
                  <Trash2 aria-hidden />
                  Usuń wydarzenie
                </Button>
              )
            ) : (
              <span aria-hidden />
            )}
            {/* While a delete waits for its "Usuń", saving is off the table:
                one question at a time (and one row on a phone). */}
            {confirmDelete ? null : (
              <div className="ml-auto flex items-center gap-2">
                <Button type="button" variant="ghost" onClick={close} disabled={working}>
                  Anuluj
                </Button>
                <Button type="submit" disabled={working}>
                  {busy === "save" ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {event ? "Zapisz zmiany" : "Dodaj"}
                </Button>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

"use client";

import { useEffect, useRef } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { ArrowRight, CircleCheck, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { LeadField, LeadValues } from "@/lib/landing/lead";
import { cn } from "@/lib/utils";

import { requestDemo, type DemoRequestState } from "./actions";

const INITIAL: DemoRequestState = { status: "idle" };

const EMPTY: LeadValues = { name: "", email: "", company: "", website: "", budget: "", message: "" };

// The login form's field: soft chip fill, white with a lime ring on focus,
// a coral edge when invalid. (The forms plugin's own select arrow stays.)
const FIELD =
  "w-full rounded-2xl border border-line bg-chip px-4 text-base text-foreground transition-[background-color,box-shadow,border-color] duration-150 placeholder:text-muted-foreground hover:bg-[var(--chip-hover)] focus-visible:border-foreground/40 focus-visible:bg-card focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-lime/45 dark:focus-visible:bg-chip aria-[invalid=true]:border-negative";

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" disabled={pending} className="h-[52px] w-full text-base sm:w-auto">
      {pending ? (
        <>
          <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
          Wysyłam…
        </>
      ) : (
        <>
          Umów rozmowę
          <ArrowRight aria-hidden />
        </>
      )}
    </Button>
  );
}

function Field({
  name,
  label,
  hint,
  error,
  children,
}: {
  name: LeadField;
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={`lead-${name}`} className="text-sm font-medium text-foreground">
        {label}
        {hint ? <span className="font-normal text-ink-3"> {hint}</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`lead-${name}-error`} className="text-sm text-negative">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * "Umów 15-min rozmowę": a Server Action form (app/kaleido/actions.ts). Our
 * own Polish messages instead of the browser's (noValidate); what was typed
 * survives an error. The trap field and the budget options come from the
 * page, so lib/landing/lead.ts (zod, node:crypto) never reaches the browser.
 */
export function DemoForm({
  budgetOptions,
  limits,
  honeypotField,
}: {
  budgetOptions: ReadonlyArray<{ value: string; label: string }>;
  limits: Record<Exclude<LeadField, "budget">, number>;
  honeypotField: string;
}) {
  const [state, formAction] = useFormState(requestDemo, INITIAL);
  const formRef = useRef<HTMLFormElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  const errors = state.status === "invalid" ? state.errors : {};
  const values = state.status === "invalid" || state.status === "failed" ? state.values : EMPTY;

  useEffect(() => {
    if (state.status === "sent") {
      doneRef.current?.focus();
    } else if (state.status === "invalid") {
      // Straight to the first field that needs fixing.
      formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    }
  }, [state]);

  if (state.status === "sent") {
    return (
      <div ref={doneRef} tabIndex={-1} role="status" className="flex flex-col items-start gap-4 outline-none">
        <span className="grid h-14 w-14 place-items-center rounded-[18px] bg-lime-soft text-positive">
          <CircleCheck className="h-6 w-6" aria-hidden />
        </span>
        <p className="text-[24px] font-medium leading-tight tracking-[-0.03em] text-foreground">
          Dzięki! Odezwiemy się w ciągu 1 dnia roboczego.
        </p>
        <p className="text-[15px] leading-relaxed text-ink-2">
          W międzyczasie możesz obejrzeć{" "}
          <a href="/demo-full" className="font-medium text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground">
            demo na żywo
          </a>
          .
        </p>
      </div>
    );
  }

  const describe = (name: LeadField) => (errors[name] ? `lead-${name}-error` : undefined);
  const invalid = (name: LeadField) => (errors[name] ? true : undefined);

  return (
    <form ref={formRef} action={formAction} noValidate className="flex flex-col gap-5">
      <p className="text-[14px] text-ink-2">Wystarczy e-mail&nbsp;- resztę dopisz, jeśli chcesz.</p>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="name" label="Imię" error={errors.name}>
          <input
            id="lead-name"
            name="name"
            type="text"
            autoComplete="given-name"
            maxLength={limits.name}
            defaultValue={values.name}
            aria-invalid={invalid("name")}
            aria-describedby={describe("name")}
            className={cn(FIELD, "h-12")}
          />
        </Field>
        <Field name="email" label="E-mail" hint="(wymagany)" error={errors.email}>
          <input
            id="lead-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            maxLength={limits.email}
            placeholder="imie@firma.pl"
            defaultValue={values.email}
            aria-invalid={invalid("email")}
            aria-describedby={describe("email")}
            className={cn(FIELD, "h-12")}
          />
        </Field>
        <Field name="company" label="Firma lub sklep" error={errors.company}>
          <input
            id="lead-company"
            name="company"
            type="text"
            autoComplete="organization"
            maxLength={limits.company}
            defaultValue={values.company}
            aria-invalid={invalid("company")}
            aria-describedby={describe("company")}
            className={cn(FIELD, "h-12")}
          />
        </Field>
        <Field name="website" label="Adres strony" error={errors.website}>
          <input
            id="lead-website"
            name="website"
            type="text"
            inputMode="url"
            autoComplete="url"
            maxLength={limits.website}
            placeholder="sklep.pl"
            defaultValue={values.website}
            aria-invalid={invalid("website")}
            aria-describedby={describe("website")}
            className={cn(FIELD, "h-12")}
          />
        </Field>
      </div>

      <Field name="budget" label="Miesięczny budżet reklamowy" error={errors.budget}>
        <select
          id="lead-budget"
          name="budget"
          defaultValue={values.budget}
          aria-invalid={invalid("budget")}
          aria-describedby={describe("budget")}
          className={cn(FIELD, "h-12 pr-10")}
        >
          <option value="">Wybierz (opcjonalnie)</option>
          {budgetOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>

      <Field name="message" label="Wiadomość" hint="(opcjonalnie)" error={errors.message}>
        <textarea
          id="lead-message"
          name="message"
          rows={4}
          maxLength={limits.message}
          placeholder="Np. jakie kanały reklamowe prowadzicie albo o co chcesz zapytać."
          defaultValue={values.message}
          aria-invalid={invalid("message")}
          aria-describedby={describe("message")}
          className={cn(FIELD, "min-h-[7.5rem] resize-y py-3")}
        />
      </Field>

      {/* The trap: off-screen, out of the tab order, hidden from screen readers. */}
      <div aria-hidden className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden">
        <label htmlFor="lead-extra">Zostaw to pole puste</label>
        <input id="lead-extra" name={honeypotField} type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      {state.status === "failed" ? (
        <p role="alert" className="rounded-2xl bg-negative-soft px-4 py-3 text-sm leading-relaxed text-negative">
          {state.message}
        </p>
      ) : null}
      {state.status === "invalid" ? (
        <p role="alert" className="sr-only">
          Popraw zaznaczone pola.
        </p>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
        <SubmitButton />
        <p className="text-[13px] leading-relaxed text-ink-3">
          Dane z formularza wykorzystamy tylko do odpowiedzi.{" "}
          <a href="/privacy" className="underline decoration-line underline-offset-4 hover:text-foreground">
            Polityka prywatności
          </a>
        </p>
      </div>
    </form>
  );
}

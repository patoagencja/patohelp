"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { FIELD_CLASS } from "./form-styles";
import { checkMerchantId, saveMerchantId, type MerchantActionResult } from "./merchant-actions";

/**
 * The Merchant Center id field with "Zapisz" (saves, then checks at once)
 * and "Sprawdź" (checks what is typed, saves nothing). The answer stays
 * under the field, so the agency can read which step is missing.
 */
export function MerchantForm({ clientSlug, savedId }: { clientSlug: string; savedId: string | null }) {
  const [value, setValue] = useState(savedId ?? "");
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<"save" | "check" | null>(null);
  const [result, setResult] = useState<MerchantActionResult | null>(null);

  const run = (kind: "save" | "check") => {
    setBusy(kind);
    setResult(null);
    startTransition(async () => {
      try {
        const r = kind === "save" ? await saveMerchantId(clientSlug, value) : await checkMerchantId(clientSlug, value);
        setResult(r);
        if (kind === "save" && r.saved !== undefined) setValue(r.saved ?? "");
      } catch {
        setResult({ ok: false, text: "Nie udało się - spróbuj ponownie za chwilę." });
      } finally {
        setBusy(null);
      }
    });
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        run("save");
      }}
    >
      <label htmlFor="merchant-id" className="text-xs text-muted-foreground">
        ID konta Merchant Center
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          id="merchant-id"
          name="merchant_id"
          inputMode="numeric"
          autoComplete="off"
          placeholder="np. 123456789"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={`${FIELD_CLASS} w-full tabular-nums sm:max-w-[220px]`}
        />
        <div className="flex gap-2">
          <Button type="submit" size="pill" disabled={pending}>
            {busy === "save" ? "Zapisuję…" : "Zapisz"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="pill"
            disabled={pending || (!value.trim() && !savedId)}
            onClick={() => run("check")}
          >
            {busy === "check" ? "Sprawdzam…" : "Sprawdź"}
          </Button>
        </div>
      </div>
      {result ? (
        <p role="status" className={`break-words text-xs [overflow-wrap:anywhere] ${result.ok ? "text-positive" : "text-warning"}`}>
          {result.text}
        </p>
      ) : null}
    </form>
  );
}

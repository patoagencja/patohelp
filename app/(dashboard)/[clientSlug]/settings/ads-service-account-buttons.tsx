"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import {
  checkAdsServiceAccount,
  switchAllAdsToServiceAccount,
  type AdsServiceAccountCheck,
  type AdsServiceAccountSwitch,
} from "./ads-service-account-actions";

/** "Przełączono 1 klienta / 3 klientów" (genitive after a count). */
function clients(n: number): string {
  return n === 1 ? "1 klienta" : `${n} klientów`;
}

function checkText(r: AdsServiceAccountCheck): string {
  if (!r.ok) return r.error;
  const where = r.mcc ? `MCC ${r.mcc}` : "konta, do których je dodano";
  const sample = r.sample.length ? ` (np. ${r.sample.join(", ")})` : "";
  return `Działa: konto serwisowe widzi ${where}. Kont klientów: ${r.accounts}${sample}.`;
}

function switchText(r: AdsServiceAccountSwitch): string {
  if (!r.ok) return r.error;
  const parts = [
    r.switched.length ? `Przełączono ${clients(r.switched.length)}: ${r.switched.join(", ")}.` : "Nikogo nie przełączono.",
  ];
  if (r.already) parts.push(`Już na koncie serwisowym: ${r.already}.`);
  if (r.skipped.length) {
    parts.push(
      `Bez zmian (konto serwisowe nie widzi wszystkich ich kont): ${r.skipped
        .map((s) => `${s.name} - brak ${s.missing.join(", ")}`)
        .join("; ")}.`
    );
  }
  if (r.empty) parts.push(`Bez wybranych kont: ${r.empty}.`);
  return parts.join(" ");
}

/**
 * "Sprawdź" and "Przełącz wszystkich" on the agency's Google Ads
 * service-account card. Results stay on the card, so the agency can read
 * which clients were left out and why.
 */
export function AdsServiceAccountButtons({ clientSlug }: { clientSlug: string }) {
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<"check" | "switch" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const run = (kind: "check" | "switch") => {
    setBusy(kind);
    setResult(null);
    startTransition(async () => {
      try {
        if (kind === "check") {
          const r = await checkAdsServiceAccount(clientSlug);
          setResult({ ok: r.ok, text: checkText(r) });
        } else {
          const r = await switchAllAdsToServiceAccount(clientSlug);
          setResult({ ok: r.ok, text: switchText(r) });
        }
      } catch {
        setResult({ ok: false, text: "Nie udało się - spróbuj ponownie za chwilę." });
      } finally {
        setBusy(null);
      }
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="pill" disabled={pending} onClick={() => run("check")}>
          {busy === "check" ? "Sprawdzam…" : "Sprawdź"}
        </Button>
        <Button type="button" size="pill" disabled={pending} onClick={() => run("switch")}>
          {busy === "switch" ? "Przełączam…" : "Przełącz wszystkich klientów"}
        </Button>
      </div>
      {result ? (
        <p role="status" className={result.ok ? "text-xs text-positive" : "text-xs text-warning"}>
          {result.text}
        </p>
      ) : null}
    </div>
  );
}

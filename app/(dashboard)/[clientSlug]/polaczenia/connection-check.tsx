"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, CircleSlash, Loader2, Search, UserCog } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { CheckedAsset, CheckedState } from "@/lib/connections/attach";
import { displayAssetId, type ConnectionProvider } from "@/lib/connections/ids";
import type { CheckResponse } from "@/lib/connections/service";
import { cn } from "@/lib/utils";

import { CHECKBOX_CLASS, FIELD_CLASS } from "../settings/form-styles";
import { attachAccounts, checkConnection } from "./actions";

const FIELD = cn(FIELD_CLASS, "min-w-0 flex-1 text-sm");

const ID_PLACEHOLDER: Record<ConnectionProvider, string> = {
  meta_ads: "np. 1234567890123456",
  google_ads: "np. 123-456-7890",
  ga4: "np. 312345678",
};

const ID_LABEL: Record<ConnectionProvider, string> = {
  meta_ads: "ID konta reklamowego",
  google_ads: "ID konta Google Ads",
  ga4: "ID usługi GA4",
};

const ID_HINT: Record<ConnectionProvider, string> = {
  meta_ads: "Znajdziecie je w Menedżerze reklam (lista kont) albo w Ustawieniach firmy → Konta reklamowe. Kilka ID oddzielcie przecinkiem.",
  google_ads: "Numer w prawym górnym rogu Google Ads, obok nazwy konta. Kilka ID oddzielcie przecinkiem.",
  ga4: "GA4 → Administracja → Szczegóły usługi → „Identyfikator usługi” (same cyfry, nie „G-…”).",
};

const STATE_TEXT: Record<CheckedState, string> = {
  selected_ok: "w panelu - widzimy je",
  selected_missing: "w panelu - nie widzimy go",
  available: "widzimy je - można dodać",
  taken: "podpięte u innego klienta",
  unassigned: "udostępnione, ale nieprzypisane",
  not_visible: "nie widzimy go",
};

function StateIcon({ state }: { state: CheckedState }) {
  if (state === "selected_ok" || state === "available") {
    return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden />;
  }
  if (state === "unassigned") return <UserCog className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />;
  if (state === "not_visible") return <CircleSlash className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;
  return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />;
}

/** What to say under an asset that needs a step from someone. */
function explain(a: CheckedAsset, agency: boolean, identityName: string | null): string | null {
  if (a.state === "selected_missing" || a.state === "unassigned") {
    const assigned = a.state === "unassigned" || a.unassigned;
    if (assigned) {
      return agency
        ? `Klient udostępnił konto, ale użytkownik systemowy${identityName ? ` „${identityName}”` : ""} nie ma go przypisanego: Ustawienia firmy → Użytkownicy systemu → Przypisz zasoby → to konto → „Wyświetlanie wyników”.`
        : "Konto jest już udostępnione - agencja musi je jeszcze u siebie przypisać. Nic więcej nie musicie robić.";
    }
    return agency
      ? "Klient usunął dostęp - dostał instrukcję e-mailem (jeśli ma adresy do powiadomień)."
      : "Dodajcie dostęp ponownie (kroki powyżej), potem kliknijcie „Sprawdź”.";
  }
  if (a.state === "not_visible") {
    return agency
      ? "Konto agencji tego nie widzi."
      : "Sprawdźcie, czy dostęp jest dodany i czy ID się zgadza. Dostęp działa zwykle po kilku minutach.";
  }
  if (a.state === "taken" && a.takenBy) return `Już u: ${a.takenBy}. Możesz dodać, jeśli to celowe.`;
  return null;
}

type CheckOk = Extract<CheckResponse, { ok: true }>;

/**
 * The "Sprawdź" answer as a list: what is in the panel, what can be added
 * (a checkbox), what needs someone's step. Presentational; the state lives
 * in ConnectionCheck.
 */
export function CheckResults({
  provider,
  agency,
  result,
  picked,
  onToggle,
}: {
  provider: ConnectionProvider;
  agency: boolean;
  result: CheckOk;
  picked: ReadonlySet<string>;
  onToggle: (id: string, checked: boolean) => void;
}) {
  const [filter, setFilter] = useState("");
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return result.assets;
    return result.assets.filter((a) => `${a.name ?? ""} ${a.id}`.toLowerCase().includes(q));
  }, [result, filter]);

  return (
    <div className="space-y-3" aria-live="polite">
      {result.assets.length > 12 ? (
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filtruj po nazwie lub ID"
          aria-label="Filtruj konta"
          className={cn(FIELD, "w-full")}
        />
      ) : null}
      {result.assets.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nie ma tu jeszcze żadnych kont.</p>
      ) : (
        <ul className="max-h-80 space-y-1 overflow-y-auto rounded-[20px] bg-chip p-2">
          {shown.map((a) => {
            const selectable = a.state === "available" || (agency && a.state === "taken");
            const note = explain(a, agency, result.identityName);
            return (
              <li key={`${a.state}:${a.id}`}>
                <label
                  className={cn(
                    "flex items-start gap-2.5 rounded-[14px] px-2.5 py-2 text-sm",
                    selectable && "cursor-pointer hover:bg-[var(--chip-hover)]"
                  )}
                >
                  {selectable ? (
                    <input
                      type="checkbox"
                      className={cn("mt-px", CHECKBOX_CLASS)}
                      checked={picked.has(a.id)}
                      onChange={(e) => onToggle(a.id, e.target.checked)}
                    />
                  ) : (
                    <StateIcon state={a.state} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium">{a.name ?? displayAssetId(provider, a.id)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {a.name ? `${displayAssetId(provider, a.id)} · ` : ""}
                      {STATE_TEXT[a.state]}
                      {a.status ? ` · ${a.status}` : ""}
                    </span>
                    {note ? <span className="mt-0.5 block text-xs text-ink-2">{note}</span> : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {result.identityChanges ? (
        result.switchBlockedBy.length ? (
          <p className="rounded-[16px] bg-chip px-3 py-2.5 text-xs text-ink-2">
            Połączenie korzysta jeszcze z logowania osoby z agencji. Żeby było stałe, nasza tożsamość musi widzieć
            wszystkie konta w panelu - brakuje: {result.switchBlockedBy.join(", ")}.
          </p>
        ) : (
          <p className="rounded-[16px] bg-positive-soft px-3 py-2.5 text-xs text-foreground">
            Widzimy wszystkie konta w panelu. „Zapisz” przełączy połączenie na stałe - przez konto agencji, bez
            wygasania.
          </p>
        )
      ) : null}
    </div>
  );
}

/**
 * "Sprawdź" + "Zapisz" for one platform. A client types the ids they shared
 * with us (they never see our identity's list - it holds every client's
 * accounts); the agency gets that whole list. The server repeats every check
 * on save.
 */
export function ConnectionCheck({
  clientSlug,
  provider,
  agency,
  hasSelected,
}: {
  clientSlug: string;
  provider: ConnectionProvider;
  agency: boolean;
  hasSelected: boolean;
}) {
  const router = useRouter();
  const inputId = useId();
  const hintId = useId();
  const [ids, setIds] = useState("");
  const [result, setResult] = useState<CheckResponse | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [checking, startCheck] = useTransition();
  const [saving, startSave] = useTransition();

  function runCheck() {
    startCheck(async () => {
      const res = await checkConnection({ clientSlug, provider, ids });
      setResult(res);
      // A client's typed, readable ids are ticked for them; the agency picks.
      setPicked(
        new Set(res.ok && !agency ? res.assets.filter((a) => a.state === "available").map((a) => a.id) : [])
      );
      if (!res.ok) toast.error(res.error);
    });
  }

  function save() {
    startSave(async () => {
      const res = await attachAccounts({ clientSlug, provider, ids: [...picked] });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        res.added > 0
          ? `Dodano ${res.added} ${res.added === 1 ? "konto" : "konta"}. Dane pojawią się w ciągu kilku minut.`
          : "Połączenie jest teraz stałe - przez konto agencji."
      );
      setResult(null);
      setPicked(new Set());
      setIds("");
      router.refresh();
    });
  }

  const ok = result?.ok ? result : null;
  const canSwitch = !!ok?.identityChanges && ok.switchBlockedBy.length === 0;
  const canSave = picked.size > 0 || canSwitch;

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          {ID_LABEL[provider]}
          {agency ? <span className="font-normal text-muted-foreground"> (opcjonalnie)</span> : null}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id={inputId}
            value={ids}
            onChange={(e) => setIds(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                runCheck();
              }
            }}
            inputMode={provider === "ga4" ? "numeric" : "text"}
            autoComplete="off"
            placeholder={ID_PLACEHOLDER[provider]}
            aria-describedby={hintId}
            className={FIELD}
          />
          <Button
            type="button"
            size="pill"
            className="gap-1.5"
            onClick={runCheck}
            disabled={checking || (!agency && !ids.trim() && !hasSelected)}
          >
            {checking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />}
            {checking ? "Sprawdzam…" : "Sprawdź"}
          </Button>
        </div>
        <p id={hintId} className="text-xs text-muted-foreground">
          {agency
            ? "Agencja widzi wszystkie konta dostępne dla naszej tożsamości - zaznacz te, które należą do tego klienta."
            : ID_HINT[provider]}
        </p>
      </div>

      {result && !result.ok ? (
        <p role="alert" className="flex items-start gap-2 rounded-[16px] bg-warning-soft px-3 py-2.5 text-sm text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          {result.error}
        </p>
      ) : null}

      {ok ? (
        <div className="space-y-3">
          <CheckResults
            provider={provider}
            agency={agency}
            result={ok}
            picked={picked}
            onToggle={(id, checked) =>
              setPicked((prev) => {
                const next = new Set(prev);
                if (checked) next.add(id);
                else next.delete(id);
                return next;
              })
            }
          />

          <Button type="button" size="pill" onClick={save} disabled={!canSave || saving} className="gap-1.5">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {saving ? "Zapisuję…" : picked.size > 0 ? `Zapisz (${picked.size})` : "Zapisz"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

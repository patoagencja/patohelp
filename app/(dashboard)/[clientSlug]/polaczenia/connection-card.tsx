import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, ShieldCheck } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { GRANT_VALUE_LABEL, grantSteps } from "@/lib/connections/grant";
import type { ConnectionCardData } from "@/lib/connections/load";
import type { ConnectionStatusKind } from "@/lib/connections/status";
import { cn, formatDateWarsaw } from "@/lib/utils";

import { CopyTextButton } from "../settings/copy-text-button";
import { ConnectionCheck } from "./connection-check";

const TONE: Record<ConnectionStatusKind, "positive" | "warning" | "negative" | "neutral"> = {
  ok: "positive",
  expiring: "warning",
  delayed: "warning",
  needs_renewal: "negative",
  not_connected: "neutral",
};

const DESCRIPTION: Record<ConnectionCardData["provider"], string> = {
  meta_ads: "Kampanie z Facebooka i Instagrama.",
  google_ads: "Kampanie w wyszukiwarce, YouTube i sieci Google.",
  ga4: "Ruch na stronie: źródła, urządzenia, podstrony.",
};

/** The agency's own ways in, kept out of the client's sight. */
const AGENCY_OAUTH: Record<ConnectionCardData["provider"], { href: string; label: string }> = {
  meta_ads: { href: "/api/integrations/meta/connect", label: "Połącz logowaniem Facebook" },
  google_ads: { href: "/api/integrations/google-ads/connect", label: "Połącz logowaniem Google" },
  ga4: { href: "/api/integrations/ga4/connect", label: "Połącz logowaniem Google" },
};

const MAX_LISTED = 6;

function when(iso: string): string {
  return formatDateWarsaw(iso, "dd.MM, HH:mm");
}

/**
 * One platform on the Połączenia page: status, last sync, the accounts in
 * the panel, what to add where (with the value to copy), and "Sprawdź".
 * Presentational - the page loads the data (Supabase only).
 */
export function ConnectionCard({
  data,
  clientSlug,
  agency,
  canEdit,
}: {
  data: ConnectionCardData;
  clientSlug: string;
  agency: boolean;
  /** False for a password link's shared account: it may look, not change. */
  canEdit: boolean;
}) {
  const lost = data.selected.filter((s) => s.lostSince);
  const lostByClient = lost.filter((s) => s.lostCause === "client");
  const lostByAgency = lost.filter((s) => s.lostCause === "agency");
  const listed = data.selected.slice(0, MAX_LISTED);
  const steps = grantSteps(data.provider, data.grantValue);
  const configured = data.identityConfigured && !!data.grantValue;

  return (
    <Card className="flex flex-col gap-5 p-[22px] sm:p-6">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[17px] font-semibold tracking-[-0.015em]">{data.label}</h2>
          <Pill tone={TONE[data.status.kind]}>
            {data.status.kind === "ok" ? <CheckCircle2 aria-hidden /> : null}
            {data.status.kind === "needs_renewal" ? <AlertTriangle aria-hidden /> : null}
            {data.status.kind === "expiring" ? <Clock aria-hidden /> : null}
            {data.status.label}
          </Pill>
        </div>
        <p className="text-sm text-muted-foreground">{DESCRIPTION[data.provider]}</p>
      </div>

      <dl className="space-y-2 text-sm">
        <div>
          <dt className="kick !text-[11px]">Ostatnia synchronizacja</dt>
          <dd className="mt-0.5 text-foreground">
            {data.lastSuccessAt ? when(data.lastSuccessAt) : "jeszcze nie było"}
            {data.status.catchingUp ? (
              <span className="text-muted-foreground"> · uzupełniamy brakujące dni</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="kick !text-[11px]">{data.provider === "ga4" ? "Usługi w panelu" : "Konta w panelu"}</dt>
          <dd className="mt-0.5">
            {listed.length ? (
              <ul className="space-y-0.5">
                {listed.map((a) => (
                  <li key={a.id} className={cn("break-words", a.lostSince ? "text-warning" : "text-foreground")}>
                    {a.name ?? a.label}
                    <span className="text-xs text-muted-foreground"> · {a.label}</span>
                  </li>
                ))}
                {data.selected.length > MAX_LISTED ? (
                  <li className="text-xs text-muted-foreground">i {data.selected.length - MAX_LISTED} więcej</li>
                ) : null}
              </ul>
            ) : (
              <span className="text-muted-foreground">żadne - dodajcie dostęp i kliknijcie „Sprawdź”</span>
            )}
          </dd>
        </div>
      </dl>

      {lostByClient.length ? (
        <p role="status" className="flex items-start gap-2 rounded-[16px] bg-negative-soft px-3 py-2.5 text-sm text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-negative" aria-hidden />
          <span>
            Kaleido stracił dostęp do: {lostByClient.map((a) => a.name ?? a.label).join(", ")} (od{" "}
            {formatDateWarsaw(lostByClient[0].lostSince!, "dd.MM")}). Dodajcie go ponownie - kroki poniżej.
          </span>
        </p>
      ) : null}
      {lostByAgency.length ? (
        <p className="flex items-start gap-2 rounded-[16px] bg-chip px-3 py-2.5 text-sm text-ink-2">
          <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {agency
              ? `Udostępnione, ale nieprzypisane do użytkownika systemowego: ${lostByAgency.map((a) => a.name ?? a.label).join(", ")}. Przypisz je w Ustawieniach firmy → Użytkownicy systemu.`
              : `Agencja musi jeszcze u siebie przypisać: ${lostByAgency.map((a) => a.name ?? a.label).join(", ")}. Po Waszej stronie wszystko jest dobrze.`}
          </span>
        </p>
      ) : null}

      {data.connected && data.selected.length ? (
        data.permanent ? (
          <p className="flex items-start gap-2 text-sm text-ink-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden />
            Stałe połączenie przez dostęp agencji - nie wygasa i nie zależy od niczyjego hasła.
          </p>
        ) : (
          <p className="flex items-start gap-2 text-sm text-ink-2">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            Połączone logowaniem osoby z agencji, które może wygasnąć. Dodajcie dostęp jak niżej i kliknijcie „Sprawdź” -
            połączenie stanie się stałe.
          </p>
        )
      ) : null}

      <section className="space-y-3 rounded-[20px] bg-chip p-4" aria-label="Co dodać i gdzie">
        <p className="text-sm font-semibold">Co dodać i gdzie</p>
        {configured ? (
          <>
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">{GRANT_VALUE_LABEL[data.provider]}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all rounded-[10px] bg-card px-2.5 py-1.5 text-sm text-foreground">{data.grantValue}</code>
                <CopyTextButton text={data.grantValue!} />
              </div>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-2">
              {steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </>
        ) : (
          <p className="text-sm text-ink-2">
            {agency
              ? data.provider === "meta_ads"
                ? "Brakuje stałej tożsamości Meta: ustaw META_AGENCY_BUSINESS_ID na Vercelu i wklej token użytkownika systemowego (Ustawienia → Połączenia bez rozłączeń)."
                : data.provider === "google_ads"
                  ? "Brakuje stałej tożsamości Google Ads: ustaw GOOGLE_ADS_LOGIN_CUSTOMER_ID (nasze MCC) i GOOGLE_ADS_SERVICE_ACCOUNT_JSON, a konto serwisowe dodaj w MCC (Ustawienia → Połączenia bez rozłączeń)."
                  : "Brakuje konta usługi GA4: ustaw GA4_SERVICE_ACCOUNT_JSON (albo wspólne GOOGLE_SERVICE_ACCOUNT_JSON) na Vercelu."
              : "Agencja jeszcze przygotowuje to połączenie - damy znać, co dodać."}
          </p>
        )}
      </section>

      {canEdit && configured ? (
        <ConnectionCheck
          clientSlug={clientSlug}
          provider={data.provider}
          agency={agency}
          hasSelected={data.selected.length > 0}
        />
      ) : !canEdit ? (
        <p className="text-xs text-muted-foreground">
          Ten dostęp jest tylko do podglądu - połączenia zmienia osoba z kontem e-mail albo agencja.
        </p>
      ) : null}

      {agency ? (
        <details className="group rounded-[16px] bg-chip px-4 py-3 text-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium [&::-webkit-details-marker]:hidden">
            Inne sposoby (agencja)
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="mt-3 space-y-2 text-ink-2">
            {data.lastError ? (
              <p className="break-words text-xs text-muted-foreground">
                Ostatni błąd synchronizacji: {data.lastError.length > 300 ? `${data.lastError.slice(0, 300)}…` : data.lastError}
              </p>
            ) : null}
            <ul className="space-y-1.5">
              <li>
                <a
                  href={`${AGENCY_OAUTH[data.provider].href}?client=${encodeURIComponent(clientSlug)}`}
                  className="font-medium text-foreground underline underline-offset-2"
                >
                  {AGENCY_OAUTH[data.provider].label}
                </a>{" "}
                - logowanie osoby z agencji (może wygasnąć; tylko dla agencji).
              </li>
              {data.provider === "meta_ads" ? (
                <li>
                  <Link href={`/${clientSlug}/settings#meta-system-token`} className="font-medium text-foreground underline underline-offset-2">
                    Wklej token użytkownika systemowego
                  </Link>{" "}
                  - zostanie też zapamiętany jako stała tożsamość agencji.
                </li>
              ) : null}
              {data.provider === "ga4" ? (
                <li>
                  <Link href={`/${clientSlug}/settings/ga4-service-account`} className="font-medium text-foreground underline underline-offset-2">
                    Konto usługi po numerze usługi
                  </Link>
                </li>
              ) : null}
              <li>
                <Link href={`/${clientSlug}/settings#integracje`} className="font-medium text-foreground underline underline-offset-2">
                  Wybór i usuwanie kont w Ustawieniach
                </Link>
              </li>
            </ul>
          </div>
        </details>
      ) : null}

      {agency && data.connectedByClientAt ? (
        <p className="text-xs text-muted-foreground">Ostatnio podłączone przez klienta: {formatDateWarsaw(data.connectedByClientAt, "dd.MM")}</p>
      ) : null}
    </Card>
  );
}

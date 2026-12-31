import { cache } from "react";
import Link from "next/link";

import { HealthNotice } from "@/components/dashboard/health-notice";
import { noticedSourceOf, type NoticedSource } from "@/lib/alerts/overview-story";
import { CONNECTION_PROVIDERS } from "@/lib/connections/ids";
import { confirmedLosses, type LossState } from "@/lib/connections/reminders";
import { readLossState } from "@/lib/connections/state";
import { EXPIRING_SOON_DAYS } from "@/lib/connections/status";
import { healthNotices } from "@/lib/dashboard/health-notice";
import {
  getExpiringTokens,
  getIdleAdSources,
  getPartialSyncFailures,
  getUnhealthyIntegrations,
  PROVIDER_LABEL,
  type ExpiringToken,
  type IdleAdSource,
  type PartialSyncFailure,
  type ProviderHealth,
} from "@/lib/dashboard/integration-health";
import { isMetaSessionInvalidated } from "@/lib/integrations/errors";
import { createAdminClient } from "@/lib/supabase/admin";

// Per-request memo: the layout starts the health read as soon as it knows the
// client (preloadIntegrationHealth), and the banner - which only renders after
// the layout's own awaits - picks up the same promise instead of starting late.
// The helpers swallow their own errors.
const getUnhealthyForRequest = cache(getUnhealthyIntegrations);
const getIdleForRequest = cache(getIdleAdSources);

export function preloadIntegrationHealth(clientId: string): void {
  void getUnhealthyForRequest(clientId);
  void getIdleForRequest(clientId);
}

/**
 * The sources the notice above the page says stopped delivering, from the
 * layout's own read in this request: "Dlaczego spadło?" points at the notice
 * instead of telling the same data gap again (lib/alerts/overview-story).
 * Broken sources only - every viewer's notice leads with them; a source
 * just reconnected gets its line only when nothing else is wrong (see
 * healthNotices), so it isn't counted on. Never throws.
 */
export async function getNoticedSourcesForRequest(clientId: string): Promise<NoticedSource[]> {
  const health = await getUnhealthyForRequest(clientId).catch(() => [] as ProviderHealth[]);
  const sources = health
    .filter((h) => !h.reconnected)
    .map((h) => noticedSourceOf(h.provider))
    .filter((s): s is NoticedSource => s !== null);
  return Array.from(new Set(sources));
}

function since(h: ProviderHealth): string {
  if (h.hoursSinceSuccess === null) return "nigdy się nie zsynchronizowało";
  const days = Math.floor(h.hoursSinceSuccess / 24);
  if (days >= 1) return `brak danych od ${days} ${days === 1 ? "dnia" : "dni"}`;
  const hours = Math.max(1, Math.round(h.hoursSinceSuccess));
  return `brak danych od ${hours} godz.`;
}

/** When the last attempt happened - "failing now" vs "nothing even tried". */
function attempt(h: ProviderHealth): string | null {
  if (h.hoursSinceAttempt === null) return null;
  if (h.hoursSinceAttempt < 1.5) return "ostatnia próba przed chwilą";
  const days = Math.floor(h.hoursSinceAttempt / 24);
  if (days >= 1)
    return `ostatnia próba ${days} ${days === 1 ? "dzień" : "dni"} temu`;
  return `ostatnia próba ${Math.round(h.hoursSinceAttempt)} godz. temu`;
}

/** Providers we can re-authorise straight from here in one click. */
export const RECONNECT_PATH: Partial<Record<ProviderHealth["provider"], string>> = {
  ga4: "/api/integrations/ga4/connect",
  google_ads: "/api/integrations/google-ads/connect",
  meta_ads: "/api/integrations/meta/connect",
  tiktok_ads: "/api/integrations/tiktok/connect",
};

const LINK = "font-medium text-foreground underline underline-offset-2 transition-colors hover:text-primary";

function advice(h: ProviderHealth, clientSlug: string): React.ReactNode {
  const reconnect = RECONNECT_PATH[h.provider];

  // Nothing ticked is not an expired token: reconnecting doesn't help, and
  // "połącz ponownie" sent people round in circles thinking Meta kept expiring.
  if (/Brak wybranych kont/.test(h.lastError ?? "")) {
    return (
      <>
        żadne konto reklamowe nie jest zaznaczone, więc nic się nie pobiera (token jest w
        porządku).{" "}
        <Link href={`/${clientSlug}/settings#integracje`} className={LINK}>
          Zaznacz konta w Ustawieniach
        </Link>
        .
      </>
    );
  }

  if (h.provider === "meta_ads" && isMetaSessionInvalidated(h.lastError)) {
    return (
      <>
        Facebook unieważnił sesję (ktoś zmienił hasło do konta, którym podpięto
        klientów, albo Facebook zresetował ją ze względów bezpieczeństwa) - zwykły
        token z logowania przestał działać i nie wróci sam. Rozwiązanie na stałe:{" "}
        <Link href={`/${clientSlug}/settings#meta-system-token`} className={LINK}>
          wklej token System User, który nie wygasa i nie zależy od hasła
        </Link>
        {reconnect ? (
          <>
            {" "}
            (albo na szybko{" "}
            <a href={`${reconnect}?client=${clientSlug}`} className={LINK}>
              połącz ponownie
            </a>{" "}
            - naprawi też innych klientów z tym samym logowaniem)
          </>
        ) : null}
        .
      </>
    );
  }

  // The agency's service-account setup: the message below says exactly what
  // (add it to the MCC, admin.google.com, a new key); a reconnect can't help.
  if (h.serviceAccountIssue) {
    return (
      <>
        konto serwisowe nie ma dostępu albo nie jest jeszcze ustawione - co zrobić, mówi komunikat
        poniżej (instrukcja:{" "}
        <Link
          href={`/${clientSlug}/settings#${h.provider === "google_ads" ? "google-ads-service-account" : "google-stability"}`}
          className={LINK}
        >
          Ustawienia → Połączenia bez rozłączeń
        </Link>
        ).
      </>
    );
  }

  // Google refresh tokens dying ~7 days after consent = OAuth app in Testing.
  // Another reconnect only buys another week; say exactly where to fix it.
  if (h.tokenExpired && h.testingModeSuspected) {
    return (
      <>
        <b className="font-semibold text-foreground">
          Aplikacja Google jest w trybie Testing - tokeny wygasają po 7 dniach.
        </b>{" "}
        Napraw: Google Cloud Console → APIs &amp; Services → OAuth consent screen →
        Publish app (
        <Link href={`/${clientSlug}/settings#google-stability`} className={LINK}>
          który projekt
        </Link>
        ), potem{" "}
        {reconnect ? (
          <a href={`${reconnect}?client=${clientSlug}`} className={LINK}>
            połącz ponownie
          </a>
        ) : (
          "połącz ponownie"
        )}{" "}
        - naprawi to wszystkich klientów z tym samym kontem Google
        {h.provider === "ga4" ? (
          <>
            {" "}
            (albo{" "}
            <Link href={`/${clientSlug}/settings/ga4-service-account`} className={LINK}>
              podłącz GA4 przez konto usługi
            </Link>
            )
          </>
        ) : null}
        .
      </>
    );
  }

  // Reconnecting overwrites the stored credentials, so there is no need to
  // disconnect first - link straight at the OAuth flow.
  if (h.tokenExpired && reconnect) {
    // Reconnecting alone just restarts the clock; point at the permanent fix
    // where one exists so this is the last time.
    const permanent =
      h.provider === "meta_ads"
        ? { text: "wklej token, który nie wygasa", href: `/${clientSlug}/settings#meta-system-token` }
        : h.provider === "ga4"
          ? {
              text: "połącz przez konto usługi (nie wygasa)",
              href: `/${clientSlug}/settings/ga4-service-account`,
            }
          : null;
    return (
      <>
        token wygasł -{" "}
        <a href={`${reconnect}?client=${clientSlug}`} className={LINK}>
          połącz ponownie jednym kliknięciem
        </a>{" "}
        (naprawi też innych klientów z tym samym logowaniem)
        {permanent ? (
          <>
            {" "}
            albo{" "}
            <Link href={permanent.href} className={LINK}>
              {permanent.text}
            </Link>
          </>
        ) : null}
        .
      </>
    );
  }
  return (
    <>
      sprawdź połączenie w{" "}
      <Link
        href={`/${clientSlug}/settings`}
        className="font-medium text-foreground underline underline-offset-2"
      >
        Ustawieniach
      </Link>
      {reconnect ? (
        <>
          {" "}
          lub{" "}
          <a
            href={`${reconnect}?client=${clientSlug}`}
            className="font-medium text-foreground underline underline-offset-2"
          >
            połącz ponownie
          </a>
        </>
      ) : null}
      .
    </>
  );
}

/** Provider errors can be long (five accounts joined); for the list, 300 characters. */
function shortError(message: string, max = 300): string {
  return message.length > max ? `${message.slice(0, max)}…` : message;
}

/** One entry of the agency's technical list. */
function DetailRow({ label, chip, children }: { label: string; chip?: string; children: React.ReactNode }) {
  return (
    <li className="space-y-1 py-2.5 first:pt-0 last:pb-0">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-foreground">{label}</span>
        {chip ? (
          <span className="inline-flex h-5 items-center rounded-full bg-chip px-2 text-[11px] font-medium text-ink-2">{chip}</span>
        ) : null}
      </p>
      <div className="leading-relaxed">{children}</div>
    </li>
  );
}

/** The raw provider message: what tells an expired token from a key / env / limit problem. */
function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="break-words font-mono text-[11.5px] leading-relaxed text-muted-foreground">{shortError(message)}</p>;
}

/** Lost-access entries the reminder cron confirmed (report_cache; never throws). */
const getLossesForRequest = cache(async (clientId: string): Promise<LossState> => {
  try {
    return await readLossState(createAdminClient(), clientId);
  } catch {
    return {};
  }
});

/**
 * Accounts our agency identity confirmedly lost access to because the client
 * removed it - theirs to add back. (Meta accounts merely unassigned on our
 * side are the agency's job and stay off the client's screen.)
 */
function clientLosses(state: LossState): Map<ProviderHealth["provider"], string[]> {
  const out = new Map<ProviderHealth["provider"], string[]>();
  const now = Date.now();
  for (const provider of CONNECTION_PROVIDERS) {
    const names = confirmedLosses(state[provider], now)
      .filter((l) => l.cause === "client")
      .map((l) => (l.name ? `„${l.name}”` : l.key));
    if (names.length) out.set(provider, names);
  }
  return out;
}

/**
 * Warns when a configured integration has stopped delivering data. The header's
 * "Zaktualizowano X temu" shows the newest success across ALL providers, so one
 * dead source stays invisible there - this names it instead, as one compact
 * line (lib/dashboard/health-notice.ts): a count and "Szczegóły" with the
 * technical list for the agency, a calm sentence for the client.
 */
export async function IntegrationHealthBanner({
  clientId,
  clientSlug,
  isAgency = false,
}: {
  clientId: string;
  clientSlug: string;
  isAgency?: boolean;
}) {
  const [health, expiring, idleSources, partialFailures, lossState] = await Promise.all([
    getUnhealthyForRequest(clientId),
    // The agency plans 14 days ahead; the client hears about an end date in
    // the last week, with the way to make the connection permanent.
    getExpiringTokens(clientId),
    getIdleForRequest(clientId),
    // Which of the client's accounts error is ours to chase, not theirs.
    isAgency ? getPartialSyncFailures(clientId) : Promise.resolve([]),
    getLossesForRequest(clientId),
  ]);
  return (
    <IntegrationHealthNotices
      clientSlug={clientSlug}
      isAgency={isAgency}
      health={health}
      expiring={expiring}
      idleSources={idleSources}
      partialFailures={partialFailures}
      losses={clientLosses(lossState)}
    />
  );
}

/**
 * The notices for given health facts - presentational, so the states can be
 * previewed without a database. `losses`: accounts the client removed our
 * access to, by provider.
 */
export function IntegrationHealthNotices({
  clientSlug,
  isAgency,
  health,
  expiring,
  idleSources,
  partialFailures,
  losses,
}: {
  clientSlug: string;
  isAgency: boolean;
  health: ProviderHealth[];
  expiring: ExpiringToken[];
  idleSources: IdleAdSource[];
  partialFailures: PartialSyncFailure[];
  losses: Map<ProviderHealth["provider"], string[]>;
}) {
  const connections = `/${clientSlug}/polaczenia`;
  // Just reconnected: the failure is fixed, the data just hasn't arrived yet.
  // Say that calmly instead of repeating the old "token wygasł".
  const unhealthy = health.filter((h) => !h.reconnected);
  const catchingUp = health.filter((h) => h.reconnected);
  const upcoming = expiring.filter(
    (e) =>
      !health.some((u) => u.provider === e.provider) &&
      (isAgency || e.daysLeft <= EXPIRING_SOON_DAYS)
  );
  // A provider already named as broken or catching up gets just that message.
  const idle = idleSources.filter((s) => !health.some((u) => u.provider === s.provider));
  const partial = partialFailures.filter((p) => !health.some((u) => u.provider === p.provider));
  // Lost access to some accounts of a source that otherwise still syncs.
  const partialLosses = [...losses].filter(([provider]) => !unhealthy.some((u) => u.provider === provider));

  const lines = healthNotices({
    agency: isAgency,
    connectionsHref: connections,
    broken: unhealthy.map((h) => ({
      label: h.label,
      // The client can fix their side themselves: what to grant and a
      // "Sprawdź" live on the Połączenia page. Not the agency's own
      // service-account setup.
      clientFixable: (CONNECTION_PROVIDERS as readonly string[]).includes(h.provider) && !h.serviceAccountIssue,
      lostByClient: losses.has(h.provider),
      serviceAccount: h.serviceAccountIssue,
    })),
    catchingUp: catchingUp.map((h) => h.label),
    lost: partialLosses.map(([provider]) => PROVIDER_LABEL[provider]),
    expiring: upcoming.map((e) => ({ label: e.label, daysLeft: e.daysLeft })),
    idle: idle.map((s) => ({ label: s.label, daysIdle: s.daysIdle })),
    partial: partial.map((p) => p.label),
  });
  if (!lines.length) return null;

  // The agency's technical list, behind "Szczegóły": every source with what
  // is wrong, how long, the way to fix it and the raw provider error.
  const details = isAgency ? (
    <ul className="divide-y divide-[var(--line)]">
      {unhealthy.map((h) => (
        <DetailRow key={h.provider} label={h.label} chip={losses.has(h.provider) ? "Widzi też klient" : undefined}>
          <p>
            {since(h)}
            {attempt(h) ? ` (${attempt(h)})` : ""}, {advice(h, clientSlug)}
          </p>
          {losses.has(h.provider) ? (
            <p>
              Klient zabrał dostęp do: {losses.get(h.provider)!.join(", ")} - dostał instrukcję w Połączeniach.
            </p>
          ) : null}
          <ErrorLine message={h.lastError} />
        </DetailRow>
      ))}
      {partialLosses.map(([provider, names]) => (
        <DetailRow key={`loss-${provider}`} label={PROVIDER_LABEL[provider]} chip="Widzi też klient">
          <p>
            Kaleido stracił dostęp do: {names.join(", ")} - klient musi dodać go ponownie (
            <Link href={connections} className={LINK}>
              instrukcja w Połączeniach
            </Link>
            ).
          </p>
        </DetailRow>
      ))}
      {upcoming.map((e) => (
        <DetailRow
          key={`exp-${e.provider}`}
          label={e.label}
          chip={e.daysLeft <= EXPIRING_SOON_DAYS ? "Widzi też klient" : "Widzi tylko agencja"}
        >
          <p>
            token wygaśnie za {e.daysLeft} {e.daysLeft === 1 ? "dzień" : "dni"} -{" "}
            <Link href={`/${clientSlug}/settings#meta-system-token`} className={LINK}>
              wklej token, który nie wygasa
            </Link>
            , żeby dane się nie urwały.
          </p>
        </DetailRow>
      ))}
      {catchingUp.map((h) => (
        <DetailRow key={`up-${h.provider}`} label={h.label}>
          <p>połączone ponownie - brakujące dane dociągniemy przy najbliższej synchronizacji (zwykle do 30 min).</p>
        </DetailRow>
      ))}
      {partial.map((p) => (
        <DetailRow key={`part-${p.provider}`} label={p.label} chip="Widzi tylko agencja">
          <p>część kont zwraca błąd, reszta synchronizuje się normalnie.</p>
          <ErrorLine message={p.error} />
        </DetailRow>
      ))}
      {idle.map((s) => (
        <DetailRow key={`idle-${s.provider}`} label={s.label}>
          <p>od {s.daysIdle} dni żadna reklama się nie wyświetla - dane spływają normalnie, kampanie są po prostu wstrzymane.</p>
        </DetailRow>
      ))}
    </ul>
  ) : null;

  return (
    <div className="mx-4 mt-4 space-y-2 sm:mx-6 print:hidden">
      {lines.map((line, i) => (
        <HealthNotice key={i} line={line}>
          {line.details ? details : null}
        </HealthNotice>
      ))}
    </div>
  );
}

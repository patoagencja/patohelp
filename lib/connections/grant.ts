// "What to add where": the short Polish steps a client follows to give our
// agency identity read access, shared by the Połączenia page and the
// lost-access e-mails so both always say the same thing.
// Import-free (unit tests run it under Node type stripping).

import type { ConnectionProvider } from "./ids";

/** What the client copies: our Business ID, our MCC ID, our service account address. */
export const GRANT_VALUE_LABEL: Record<ConnectionProvider, string> = {
  meta_ads: "ID naszej firmy w Meta",
  google_ads: "ID naszego konta menedżera Google Ads",
  ga4: "Adres naszego konta usługi",
};

/**
 * Numbered steps, in the order the client clicks. `value` is the thing to
 * paste (shown separately with a copy button on the page); null when the
 * agency hasn't configured it yet.
 */
export function grantSteps(provider: ConnectionProvider, value: string | null): string[] {
  const v = value ?? "(agencja jeszcze go nie ustawiła)";
  switch (provider) {
    case "meta_ads":
      return [
        "Wejdźcie na business.facebook.com → Ustawienia firmy.",
        "Użytkownicy → Partnerzy → Dodaj → „Udostępnij zasoby partnerowi”.",
        `Wpiszcie ID naszej firmy: ${v}.`,
        "Zaznaczcie swoje konta reklamowe → uprawnienie „Wyświetlanie wyników” → Zapisz.",
      ];
    case "google_ads":
      return [
        "Google Ads → Administracja → Dostęp i zabezpieczenia → Menedżerowie.",
        `Kliknijcie „+”, wpiszcie ID naszego konta menedżera: ${v} i wyślijcie prośbę.`,
        "Agencja zatwierdzi prośbę po swojej stronie.",
      ];
    case "ga4":
      return [
        "Google Analytics → Administracja → Zarządzanie dostępem do usługi.",
        `„+” → Dodaj użytkowników → wklejcie adres: ${v}.`,
        "Rola: Czytelnik (Wyświetlający) → odznaczcie powiadomienie e-mailem → Dodaj.",
      ];
  }
}

/** The "dodajcie ponownie ..." half-sentence of a lost-access e-mail. */
export function regrantPhrase(provider: ConnectionProvider, value: string | null): string {
  switch (provider) {
    case "meta_ads":
      return value
        ? `dodajcie ponownie naszą firmę jako partnera (ID firmy: ${value})`
        : "dodajcie ponownie naszą firmę jako partnera";
    case "google_ads":
      return value
        ? `połączcie je ponownie z naszym kontem menedżera (ID: ${value})`
        : "połączcie je ponownie z naszym kontem menedżera";
    case "ga4":
      return value ? `dodajcie ponownie adres ${value} jako Czytelnika` : "dodajcie ponownie nasz adres jako Czytelnika";
  }
}

/**
 * What the AGENCY clicks when a client shared a Meta ad account with our
 * business but the system user has no assignment to it yet (the identity
 * then cannot read it, and nothing on the client's side helps).
 */
export function metaAssignSteps(systemUserName: string | null, accountName: string | null): string[] {
  return [
    "business.facebook.com → Ustawienia firmy (biznes agencji).",
    `Użytkownicy → Użytkownicy systemu → ${systemUserName ?? "nasz użytkownik systemowy"} → Przypisz zasoby.`,
    `Konta reklamowe → ${accountName ? `„${accountName}”` : "konto klienta"} → „Wyświetlanie wyników” → Przypisz.`,
  ];
}

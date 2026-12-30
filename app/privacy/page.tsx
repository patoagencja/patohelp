import type { Metadata } from "next";

import { Sky } from "@/components/ui/sky";

export const metadata: Metadata = {
  title: "Polityka prywatności — Kaleido",
};

const H2 = "pt-2 text-[19px] font-medium tracking-[-0.025em] text-foreground";

// Public privacy policy. Google OAuth verification and Meta App Review both
// link to it (Meta's "data deletion instructions" URL is #usuniecie-danych),
// so it has to say exactly what the app reads, keeps and shares.
export default function PrivacyPage() {
  return (
    <main className="relative isolate min-h-screen bg-background px-4 py-10 text-foreground sm:px-6 sm:py-16">
      <Sky />
      <article className="glass mx-auto max-w-2xl rounded-glass p-6 sm:p-10">
      <p className="kick">Dokument · prywatność</p>
      <h1 className="mt-3 text-[2.25rem] font-light leading-tight tracking-[-0.045em] sm:text-[2.75rem]">Polityka prywatności</h1>
      <p className="mt-2 font-mono text-xs tracking-[0.06em] text-ink-3">Kaleido · patoagencja</p>

      <div className="mt-8 space-y-5 text-[15px] leading-relaxed text-ink-2">
        <p>
          Kaleido („Aplikacja”) to panel raportowy rozwijany przez patoagencja.
          Pokazuje firmom w jednym miejscu dane z ich kont reklamowych (Meta Ads,
          Google Ads, TikTok Ads), z Google Analytics 4 i z ich sklepu
          internetowego.
        </p>

        <h2 className={H2}>Jakie dane przetwarzamy</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Statystyki kampanii i ruchu, pobierane za zgodą właściciela konta i
            wyłącznie w trybie do odczytu: wydatki, wyświetlenia, kliknięcia,
            konwersje, sesje i zbiorcze dane demograficzne.
          </li>
          <li>
            Zbiorcze dane sprzedaży sklepu (liczba zamówień i przychód w danym
            dniu, rynek, produkt), przekazywane przez API sklepu albo plik CSV.
          </li>
          <li>
            Dane kont użytkowników panelu: adres e-mail, rola i daty logowania.
          </li>
          <li>
            Dane z formularza kontaktowego na naszej stronie (imię, e-mail, firma,
            adres strony, budżet reklamowy, wiadomość) - wyłącznie po to, żeby
            odpowiedzieć na zapytanie.
          </li>
        </ul>
        <p>
          Nie pobieramy danych osobowych klientów końcowych sklepu, takich jak
          imiona, nazwiska czy adresy kupujących.
        </p>

        <h2 className={H2}>Wykorzystanie danych Google</h2>
        <p>
          Dostęp do interfejsów API Google (Google Ads, Google Analytics) służy
          wyłącznie do pokazywania statystyk w panelu właściwego klienta oraz do
          przygotowywania dla niego automatycznych podsumowań wyników. Dane nie są
          sprzedawane, nie są wykorzystywane do celów reklamowych ani do trenowania
          modeli AI. Korzystanie z informacji otrzymanych z interfejsów API Google
          jest zgodne z
          <a
            className="font-medium text-primary underline underline-offset-2"
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noreferrer"
          >
            {" "}
            Google API Services User Data Policy
          </a>
          , w tym z wymogami Limited Use.
        </p>

        <h2 className={H2}>Komu przekazujemy dane</h2>
        <p>
          Nie sprzedajemy danych i nie udostępniamy ich innym firmom w celach
          marketingowych. Do działania Aplikacji korzystamy z dostawców usług,
          którym przekazujemy tylko dane potrzebne do danej funkcji: Vercel
          (hosting aplikacji), Supabase (baza danych), Resend (wysyłka e-maili) i
          Anthropic (model AI, który przygotowuje tekstowe podsumowania wyników;
          zgodnie z warunkami dostawcy dane te nie są wykorzystywane do trenowania
          modeli).
        </p>

        <h2 className={H2}>Przechowywanie i bezpieczeństwo</h2>
        <p>
          Tokeny dostępu są przechowywane w postaci zaszyfrowanej. Dane
          statystyczne trzymamy w bazie z dostępem ograniczonym do właściwego
          klienta (Row Level Security). Klient widzi wyłącznie własne dane. Dane
          przechowujemy przez czas korzystania z Aplikacji.
        </p>

        <h2 id="usuniecie-danych" className={`${H2} scroll-mt-8`}>Usunięcie danych</h2>
        <p>
          Dostęp Aplikacji możesz odwołać w każdej chwili: rozłączając integrację
          w panelu albo cofając zgodę w ustawieniach konta Meta lub Google. Aby
          usunąć wszystkie dane, napisz na kontakt@patoagencja.com z prośbą o
          usunięcie. Usuniemy dane konta i statystyki w ciągu 30 dni i potwierdzimy
          to e-mailem.
        </p>

        <h2 className={H2}>Twoje prawa</h2>
        <p>
          Masz prawo dostępu do swoich danych, ich poprawienia, usunięcia oraz
          sprzeciwu wobec ich przetwarzania. W tych sprawach napisz do nas.
        </p>

        <h2 className={H2}>Kontakt</h2>
        <p>
          W sprawach prywatności: kontakt@patoagencja.com
        </p>
      </div>
      </article>
    </main>
  );
}

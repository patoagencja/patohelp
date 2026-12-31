import { ChevronDown } from "lucide-react";

import { PLANS } from "@/lib/landing/plans";
import { formatPlnWhole } from "@/lib/utils";

import { DEMO_TOUR_HREF } from "./demo-links";
import { monthsText } from "./pricing";
import { Section, SectionIntro } from "./section-intro";

const LINK = "font-medium text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground";

/** The contract answer, from the same plans the price card shows. */
function contractAnswer(): React.ReactNode {
  if (PLANS.length !== 1) {
    const months = Math.min(...PLANS.map((p) => p.contractMonths));
    return (
      <>
        Umowę zawieramy na {monthsText(months)}. Cena zależy od miesięcznego budżetu reklamowego, a wszystkie warianty są w{" "}
        <a href="#cennik" className={LINK}>
          cenniku
        </a>
        .
      </>
    );
  }
  const plan = PLANS[0];
  return (
    <>
      Na {monthsText(plan.contractMonths)}.{" "}
      {plan.setupMinorUnits > 0 ? `Wdrożenie kosztuje ${formatPlnWhole(plan.setupMinorUnits)} netto jednorazowo, potem ` : "Płacisz "}
      {formatPlnWhole(plan.monthlyMinorUnits)} netto miesięcznie.
      {plan.annualPrepayMinorUnits !== undefined
        ? ` Możesz też zapłacić z góry za rok: ${formatPlnWhole(plan.annualPrepayMinorUnits)} netto.`
        : null}
    </>
  );
}

const QUESTIONS: Array<{ q: string; a: React.ReactNode }> = [
  {
    q: "Czy asystent sam zmienia coś w kampaniach?",
    a: (
      <>
        Nie. Kaleido tylko czyta dane: ostrzega, podpowiada i przypomina. Decyzje i zmiany w kampaniach zostają po Twojej stronie albo po stronie
        agencji, która je prowadzi.
      </>
    ),
  },
  {
    q: "Czy podpowiedzi pisze AI?",
    a: (
      <>
        Alerty, „Dlaczego spadło?”, przepalony budżet i kalendarz działają na regułach i Twoich danych, bez modelu językowego. Dlatego są
        powtarzalne i zawsze widać, z czego wynikają. AI pisze tylko krótki komentarz do tygodnia.
      </>
    ),
  },
  {
    q: "Skąd są dane i jak często się odświeżają?",
    a: (
      <>
        Prosto z Meta Ads, Google Ads, Google Analytics 4 i TikTok Ads, przez ich oficjalne połączenia. Sprzedaż sklepu trafia do panelu przez
        API albo plik CSV. Dane odświeżają się co godzinę, bez niczyjej pracy.
      </>
    ),
  },
  {
    q: "Czy muszę dawać wam hasła do kont reklamowych?",
    a: (
      <>
        Nie. Dostęp dajesz tak jak agencji: dodajesz nasze konto do Meta Business, Google Ads i Google Analytics. Hasła zostają u Ciebie,
        połączenie nie wygasa po kilku tygodniach, a dostęp możesz w każdej chwili odebrać.
      </>
    ),
  },
  {
    q: "Czy klient agencji zobaczy jej koszty?",
    a: <>Nie. Panel pokazuje tylko wydatki na reklamy z kont reklamowych. Opłat i prowizji agencji w nim nie ma.</>,
  },
  {
    q: "Czy Kaleido działa na telefonie?",
    a: (
      <>
        Tak. Panel działa w przeglądarce telefonu, a widok „Dziś” powstał właśnie z myślą o nim. Kaleido możesz dodać do ekranu początkowego jak
        aplikację.
      </>
    ),
  },
  {
    q: "Ile trwa wdrożenie?",
    a: <>Kilka dni od podpięcia kont. Podpinamy sprzedaż sklepu, ustawiamy cele, branże do kalendarza i alerty. Ty dostajesz gotowy panel.</>,
  },
  { q: "Na jak długo jest umowa?", a: contractAnswer() },
  {
    q: "Czy mogę zobaczyć demo?",
    a: (
      <>
        Tak, od ręki i bez rejestracji:{" "}
        <a href={DEMO_TOUR_HREF} className={LINK}>
          pełne demo na fikcyjnym sklepie
        </a>{" "}
        z przykładowymi danymi. Możesz też{" "}
        <a href="#demo" className={LINK}>
          umówić <span className="whitespace-nowrap">15-minutową</span> rozmowę
        </a>
        .
      </>
    ),
  },
];

/** FAQ on native <details>: works without JS, keyboard and screen readers included. */
export function Faq() {
  return (
    <Section id="faq" labelledBy="faq-title">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <SectionIntro id="faq-title" kick="FAQ" title="Pytania, które słyszymy najczęściej">
          Nie ma tu Twojego pytania? Zadaj je w formularzu na dole strony.
        </SectionIntro>
        <div className="space-y-2.5">
          {QUESTIONS.map(({ q, a }) => (
            <details key={q} className="group glass rounded-[22px] [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-[22px] px-5 py-4 text-[16px] font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6 sm:py-5">
                {q}
                <ChevronDown
                  className="h-5 w-5 shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                  aria-hidden
                />
              </summary>
              <p className="px-5 pb-5 text-pretty text-[15px] leading-relaxed text-ink-2 sm:px-6 sm:pb-6">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </Section>
  );
}

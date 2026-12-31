import {
  ArrowRight,
  CalendarX2,
  ChartColumn,
  FileSpreadsheet,
  Flame,
  FlaskConical,
  Handshake,
  MailCheck,
  Megaphone,
  MonitorPlay,
  Sparkles,
  Store,
  Unplug,
  type LucideIcon,
} from "lucide-react";

import Image from "next/image";

import { Button } from "@/components/ui/button";
import { BUDGET_OPTIONS, HONEYPOT_FIELD, LEAD_LIMITS } from "@/lib/landing/lead";
import { cn } from "@/lib/utils";

import { DemoForm } from "./demo-form";
import { DEMO_TOUR_HREF } from "./demo-links";
import { BrowserFrame, PhoneFrame, WindowFrame } from "./frames";
import { LiveDemoFrame } from "./live-demo";
import { KaleidoLogo } from "./logo";
import {
  AlertCardsMock,
  BrandMock,
  BudgetWasteMock,
  CalendarMock,
  ConnectionsMock,
  MockFigure,
  Nudge,
  StepBaselineMock,
  StepConnectMock,
  StepNudgeMock,
  TrackingAuditMock,
  WhyDropMock,
} from "./mocks";
import { Section, SectionIntro } from "./section-intro";
import { SHOTS } from "./shots";

const AGENCY_URL = "https://patoagencja.com";
const TEXT_LINK = "font-medium text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground";
const FULL_WIDTH_SIZES = "(min-width: 1152px) 1104px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 32px)";

/** Round icon tile in the login page's benefit style. */
function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-[15px] bg-lime-soft text-positive", className)}>
      <Icon className="h-5 w-5" aria-hidden />
    </span>
  );
}

/** The small "Nowość" tag next to a feature's kicker. */
function NewTag() {
  return (
    <span className="rounded-full bg-lime-soft px-2 py-0.5 font-sans text-[11px] font-medium normal-case tracking-normal text-positive">
      Nowość
    </span>
  );
}

function Kicker({ children, isNew = false }: { children: React.ReactNode; isNew?: boolean }) {
  return (
    <p className="kick flex flex-wrap items-center gap-2.5">
      <span>{children}</span>
      {isNew ? <NewTag /> : null}
    </p>
  );
}

// ---- hero ---------------------------------------------------------------------

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="mx-auto w-full max-w-6xl px-4 pb-16 pt-10 sm:px-6 sm:pb-24 sm:pt-20">
      <div className="mx-auto max-w-3xl text-center">
        <a
          href="#kalendarz"
          className="group inline-flex max-w-full items-center gap-2 rounded-full bg-chip py-1.5 pl-1.5 pr-3.5 text-[13px] font-medium text-ink-2 transition-colors hover:bg-[var(--chip-hover)] hover:text-foreground"
        >
          <span className="rounded-full bg-lime px-2 py-0.5 text-[11.5px] font-semibold text-lime-foreground">Nowość</span>
          <span className="truncate">
            Kalendarz sprzedażowy<span className="hidden sm:inline"> z&nbsp;wyprzedzeniem</span>
          </span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
        </a>
        <h1
          id="hero-title"
          className="mt-7 text-balance text-[2.55rem] font-light leading-[1.03] tracking-[-0.05em] text-foreground sm:text-[3.6rem] lg:text-[4.35rem]"
        >
          Asystent, który{" "}
          <span className="bg-[linear-gradient(transparent_62%,hsl(var(--lime)/0.6)_62%)] px-1 dark:bg-[linear-gradient(transparent_62%,hsl(var(--lime)/0.32)_62%)]">
            pilnuje
          </span>{" "}
          Twoich reklam i&nbsp;sklepu
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-pretty text-[17px] leading-relaxed text-ink-2 sm:text-[19px]">
          Kaleido codziennie czyta Meta Ads, Google Ads, GA4 i&nbsp;sprzedaż sklepu. Ostrzega, zanim coś się zepsuje, rano mówi, co zrobić
          dziś, i&nbsp;przypomina o&nbsp;ważnych okresach sprzedaży z&nbsp;kilkutygodniowym wyprzedzeniem.
        </p>
        <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <Button asChild size="lg" className="h-[52px] text-base">
            <a href={DEMO_TOUR_HREF}>
              Zobacz demo na żywo
              <ArrowRight aria-hidden />
            </a>
          </Button>
          <Button asChild size="lg" variant="chip" className="h-[52px] text-base">
            <a href="#demo">Umów 15-min rozmowę</a>
          </Button>
        </div>
        <p className="mt-4 text-[13px] text-ink-3">Demo działa od ręki i&nbsp;bez rejestracji, na fikcyjnym sklepie z&nbsp;przykładowymi danymi.</p>
      </div>

      <div className="relative mx-auto mt-12 max-w-[69rem] sm:mt-16">
        <BrowserFrame shot={SHOTS.overview} label="Przegląd · dane przykładowe" priority sizes={FULL_WIDTH_SIZES} />
        {/* The three promises as the assistant's own messages: a column under
            the picture on phones, a row over its bottom edge from md up. */}
        <MockFigure
          alt="Przykładowe wiadomości asystenta: piksel Meta przestał liczyć zakupy; przenieś ok. 80 zł dziennie między kampaniami; za 6 tygodni Black Friday, dziś ustal ofertę."
          className="relative z-10 -mt-4 px-3 sm:-mt-5 sm:px-8 lg:px-12"
        >
          <div className="grid gap-2.5 md:grid-cols-3 md:gap-4">
            <Nudge
              tone="warn"
              kick="Ostrzega"
              title="Piksel Meta przestał liczyć zakupy"
              text="Od 9:40, przy zwykłym ruchu. Kampanie uczą się teraz na pustych danych."
            />
            <Nudge
              tone="todo"
              kick="Podpowiada"
              title="Przenieś ok. 80 zł dziennie"
              text="Z „Prospecting | Kuchnia” do „Remarketing | Koszyk 14 dni”."
            />
            <Nudge
              tone="soon"
              kick="Przypomina"
              title="Za 6 tygodni Black Friday"
              text="Dziś: ustal ofertę i zamów kreacje. Rozgrzewka od 5.11."
            />
          </div>
        </MockFigure>
      </div>
      <p className="mt-8 text-center text-[14px] text-ink-3">
        Powstał w&nbsp;agencji performance{" "}
        <a href={AGENCY_URL} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
          patoagencja
        </a>
        , na prawdziwych kampaniach.
      </p>
    </section>
  );
}

// ---- problem ------------------------------------------------------------------

const PAINS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: Unplug,
    title: "Piksel padł w piątek, wyszło w poniedziałek",
    text: "Przez weekend kampanie uczyły się na pustych danych, bo nikt nie zaglądał do pięciu paneli.",
  },
  {
    icon: CalendarX2,
    title: "O Black Friday przypominasz sobie tydzień przed",
    text: "Za późno na nowe kreacje, rozgrzanie odbiorców i fazę uczenia. Zostaje podbić budżet.",
  },
  {
    icon: Flame,
    title: "Budżet idzie tam, gdzie nie sprzedaje",
    text: "Raport ma 16 kolumn skrótów, ale nie mówi, którą kampanię przyciąć i dokąd przenieść pieniądze.",
  },
];

export function Problem() {
  return (
    <Section id="problem" labelledBy="problem-title">
      <SectionIntro id="problem-title" kick="Znasz to?" title="Zwykły panel pokazuje liczby. Nie mówi, co z nimi zrobić." />
      <ul className="mt-10 grid gap-4 md:grid-cols-3 md:gap-5">
        {PAINS.map((p) => (
          <li key={p.title} className="glass rounded-[26px] p-6 sm:p-7">
            <IconTile icon={p.icon} className="bg-negative-soft text-negative" />
            <h3 className="mt-5 text-balance text-[19px] font-medium leading-snug tracking-[-0.025em] text-foreground">{p.title}</h3>
            <p className="mt-2 text-pretty text-[15px] leading-relaxed text-ink-2">{p.text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---- live demo ----------------------------------------------------------------

const TRY = ["zakładki u góry", "dzwonek z alertami", "Prezentuj", "wyszukiwarkę ⌘K"];

/**
 * The public demo, clickable right here: a live frame from lg up (loaded
 * only when scrolled near), a screenshot that opens the demo on phones.
 */
export function LiveDemo() {
  return (
    <Section id="demo-na-zywo" labelledBy="demo-na-zywo-title">
      <SectionIntro id="demo-na-zywo-title" kick="Demo na żywo" title="Przeklikaj demo, zanim do nas napiszesz" center>
        To prawdziwy panel na przykładowym sklepie. Klikaj śmiało, niczego nie zepsujesz.
      </SectionIntro>

      <div className="mt-10 hidden sm:mt-12 lg:block">
        <WindowFrame label="Demo na żywo · sklep Mediaspec · dane przykładowe">
          <LiveDemoFrame
            className="h-[760px]"
            placeholder={<Image src={SHOTS.overview.src} alt="" fill sizes="1104px" className="object-cover object-top" />}
          />
        </WindowFrame>
      </div>
      <a href={DEMO_TOUR_HREF} aria-label="Otwórz demo" className="mt-10 block rounded-[44px] lg:hidden">
        <PhoneFrame shot={SHOTS.demoPhone} sizes="296px" />
      </a>

      <div className="mt-8 flex flex-col items-center gap-5 lg:flex-row lg:items-start lg:justify-between">
        <p className="hidden flex-wrap items-center gap-2 text-[14px] text-ink-2 lg:flex">
          <span className="text-ink-3">Spróbuj:</span>
          {TRY.map((t) => (
            <span key={t} className="rounded-full bg-chip px-3 py-1.5 text-[13px] text-foreground">
              {t}
            </span>
          ))}
        </p>
        <div className="flex w-full flex-col items-stretch gap-2.5 text-center sm:w-auto sm:items-center lg:items-end lg:text-right">
          <Button asChild size="lg" className="h-[52px] text-base">
            <a href={DEMO_TOUR_HREF}>
              Otwórz pełne demo
              <ArrowRight aria-hidden />
            </a>
          </Button>
          <p className="text-[13px] text-ink-3">Zaczyna się od krótkiego oprowadzenia po panelu.</p>
        </div>
      </div>
    </Section>
  );
}

// ---- features -----------------------------------------------------------------

function FeatureHeading({ kick, isNew, title }: { kick: string; isNew?: boolean; title: string }) {
  return (
    <>
      <Kicker isNew={isNew}>{kick}</Kicker>
      <h3 className="mt-3 text-balance text-[1.6rem] font-light leading-[1.12] tracking-[-0.035em] text-foreground sm:text-[2rem]">
        {title}
      </h3>
    </>
  );
}

const FEATURE_TEXT = "text-pretty text-[16px] leading-relaxed text-ink-2";

/** One feature: kicker, title and one paragraph beside (or above) its picture. */
function Spotlight({
  id,
  kick,
  isNew,
  title,
  text,
  media,
  layout = "media-right",
}: {
  id?: string;
  kick: string;
  isNew?: boolean;
  title: string;
  text: string;
  media: React.ReactNode;
  /** lg+: the picture beside the text, or "wide" - the text on top and the picture across the column. */
  layout?: "media-right" | "media-left" | "wide";
}) {
  if (layout === "wide") {
    return (
      <div id={id} className="scroll-mt-28">
        <div className="grid gap-x-12 gap-y-4 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <FeatureHeading kick={kick} isNew={isNew} title={title} />
          </div>
          <p className={cn(FEATURE_TEXT, "lg:col-span-6 lg:pt-8")}>{text}</p>
        </div>
        <div className="mt-8 min-w-0 sm:mt-10">{media}</div>
      </div>
    );
  }
  const mediaLeft = layout === "media-left";
  return (
    <div id={id} className="grid scroll-mt-28 items-center gap-8 lg:grid-cols-12 lg:gap-14">
      <div className={cn("lg:col-span-5", mediaLeft && "lg:order-2")}>
        <FeatureHeading kick={kick} isNew={isNew} title={title} />
        <p className={cn(FEATURE_TEXT, "mt-4")}>{text}</p>
      </div>
      <div className={cn("min-w-0 lg:col-span-7", mediaLeft && "lg:order-1")}>{media}</div>
    </div>
  );
}

/** A half-width feature card: the text on top, its picture underneath. */
function BentoCard({
  kick,
  isNew,
  title,
  text,
  media,
}: {
  kick: string;
  isNew?: boolean;
  title: string;
  text: string;
  media: React.ReactNode;
}) {
  return (
    <li className="glass flex flex-col rounded-[30px] p-6 sm:p-8">
      <Kicker isNew={isNew}>{kick}</Kicker>
      <h3 className="mt-3 text-balance text-[1.45rem] font-light leading-[1.15] tracking-[-0.03em] text-foreground sm:text-[1.7rem]">{title}</h3>
      <p className="mt-3 text-pretty text-[15px] leading-relaxed text-ink-2">{text}</p>
      <div className="mt-7 flex flex-1 flex-col justify-end">{media}</div>
    </li>
  );
}

const EVERYDAY: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: ChartColumn,
    title: "Wynik dzień po dniu",
    text: "Przychód sklepu minus wszystkie reklamy, każdego dnia, obok tego samego dnia rok temu.",
  },
  {
    icon: FlaskConical,
    title: "Testy kreacji po ludzku",
    text: "Która reklama wygrywa, która przegrywa, a gdzie jest za wcześnie na ocenę.",
  },
  {
    icon: Sparkles,
    title: "Komentarz AI do tygodnia",
    text: "Kilka zdań po polsku: co się zmieniło i co warto omówić. Bez żargonu.",
  },
  {
    icon: MailCheck,
    title: "Podsumowania mailem",
    text: "Miesiąc w skrócie w skrzynce, a pilne alerty od razu na e-mail.",
  },
  {
    icon: MonitorPlay,
    title: "Prezentacja dla zarządu",
    text: "Panel jednym kliknięciem zamienia się w pokaz na telewizor. Przegląd zapiszesz jako PDF.",
  },
  {
    icon: FileSpreadsheet,
    title: "Excel i link z hasłem",
    text: "Każda tabela do Excela. Dostęp dla szefa czy księgowej bez zakładania kont.",
  },
];

export function Features() {
  return (
    <Section id="funkcje" labelledBy="funkcje-title">
      <SectionIntro id="funkcje-title" kick="Co robi asystent" title="Pilnuje, podpowiada i przypomina">
        Codziennie czyta Twoje reklamy, Analytics i&nbsp;sprzedaż sklepu. Odzywa się, gdy jest powód: zwykłymi słowami i&nbsp;z&nbsp;konkretnym
        następnym krokiem.
      </SectionIntro>

      <div className="mt-14 space-y-24 sm:mt-20 sm:space-y-32">
        <Spotlight
          id="kalendarz"
          kick="Przypomina · kalendarz"
          isNew
          title="Black Friday przypomni się sześć tygodni wcześniej, nie tydzień"
          text="Święta i okazje handlowe na 12 miesięcy, dobrane do Twojej branży. Przy każdej: kiedy przygotować ofertę i kreacje, kiedy rozgrzać odbiorców, kiedy ruszyć ze sprzedażą i do kiedy obiecać dostawę. Obok wynik z tego samego okresu rok temu."
          layout="wide"
          media={
            <WindowFrame label="Kalendarz · dane przykładowe">
              <MockFigure alt="Kalendarz sprzedażowy na przykładzie: Black Friday za 42 dni, dziś start przygotowań, rozgrzewka od 5.11, start sprzedaży od 16.11, szczyt 23-26.11; obok Dzień Singla, Mikołajki i Święta z fazami na jednej osi czasu.">
                <CalendarMock />
              </MockFigure>
            </WindowFrame>
          }
        />

        <Spotlight
          kick="Ostrzega · alerty"
          title="Wiesz, że coś nie działa, zanim stracisz dzień sprzedaży"
          text="Co 5 minut sprawdzamy, czy strona działa, a w ciągu dnia, czy działa koszyk, piksel Meta i Analytics. Codziennie porównujemy wyniki z tym samym dniem tygodnia i wyłapujemy wypalone kreacje oraz nagłe skoki kosztów. Każdy alert mówi zwykłymi słowami, co się stało i co sprawdzić."
          layout="media-left"
          media={
            <div className="relative mx-auto max-w-[36rem] lg:pb-10">
              <BrowserFrame
                shot={SHOTS.alerts}
                label="Alerty · dane przykładowe"
                className="lg:mr-16"
                sizes="(min-width: 1024px) 512px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 32px)"
              />
              <MockFigure
                alt="Przykładowe alerty: wypalona kreacja w Meta Ads (częstotliwość 4,6, klikalność −27%) i kliknięcie w Google Ads o 52% droższe niż zwykle."
                className="relative z-10 -mt-10 px-3 sm:px-8 lg:absolute lg:-right-6 lg:bottom-0 lg:mt-0 lg:w-[22rem] lg:px-0"
              >
                <AlertCardsMock />
              </MockFigure>
            </div>
          }
        />

        <Spotlight
          kick="Ostrzega · Dlaczego spadło?"
          isNew
          title="Przy spadku od razu widzisz najpewniejszą przyczynę"
          text="Gdy sprzedaż albo ruch spada, Kaleido samo sprawdza zwykłe przyczyny: stronę, koszyk, piksel, budżety, droższe wyświetlenia, słabszą klikalność i zmęczone kreacje. Pisze, co najpewniej się stało, i pokazuje liczby, które o tym świadczą. To, co wykluczyło, też widać."
          media={
            <WindowFrame label="Przyczyna · dane przykładowe" className="mx-auto max-w-[38rem]">
              <MockFigure alt="Karta Dlaczego spadło? na przykładzie: sprzedaż z 3 dni 41 200 zł zamiast zwykłych 62 400 zł. Najpewniej droższe wyświetlenia w Meta Ads: koszt 1000 wyświetleń +46%, kliknięcia −31%, konwersja bez zmian. Wykluczone: strona, koszyk, piksel, budżety, kampanie.">
                <WhyDropMock />
              </MockFigure>
            </WindowFrame>
          }
        />

        <ul className="grid gap-5 lg:grid-cols-2">
          <BentoCard
            kick="Podpowiada · budżet"
            isNew
            title="Gdzie przepalamy budżet i dokąd go przenieść"
            text="Kampanie i zestawy, które wydają dużo przy wyraźnie gorszym wyniku niż reszta konta. Przy każdej konkretna propozycja: ile złotych dziennie przenieść i dokąd."
            media={
              <MockFigure alt="Przykład: kampania PL | Prospecting | Kuchnia wydała 9 840 zł, konwersja po 212 zł przy średniej 88 zł. Propozycja: przenieś ok. 80 zł dziennie do kampanii PL | Remarketing | Koszyk 14 dni.">
                <BudgetWasteMock />
              </MockFigure>
            }
          />
          <BentoCard
            kick="Ostrzega · audyt mierzenia"
            isNew
            title="Audyt mierzenia jednym kliknięciem"
            text="Sprawdza piksel Meta, Conversions API, zakupy w GA4 i tryb zgody Google. Mówi, czego brakuje i ile konwersji może przez to uciekać, zanim ocenisz kampanie na złych danych."
            media={
              <MockFigure alt="Przykładowy audyt: piksel Meta w porządku, Conversions API nie wysyła zdarzeń, zakupy w GA4 zgodne ze sklepem w 96%, tryb zgody Google nie wykryty. Może uciekać ok. 1 na 5 konwersji.">
                <TrackingAuditMock />
              </MockFigure>
            }
          />
        </ul>

        <Spotlight
          kick="Podpowiada · Dziś"
          title="Rano jedno spojrzenie i wiesz, co zrobić dziś"
          text="Jak poszedł wczorajszy dzień na tle zwykłego, na co uważać i co dziś robimy. Wszystko na jednym ekranie telefonu, bez szukania po zakładkach. Kaleido dodasz do ekranu początkowego jak aplikację."
          media={
            <div className="relative">
              <PhoneFrame shot={SHOTS.todayPhone} sizes="296px" />
              <MockFigure
                alt="Przykładowa pozycja z listy Co dziś robimy: podnieś budżet kampanii Telewizory o 20%, bo od tygodnia zakup kosztuje w niej o 35% mniej niż średnio."
                className="relative z-10 mx-auto -mt-10 max-w-sm px-3 lg:absolute lg:bottom-28 lg:left-0 lg:mt-0 lg:w-[21rem] lg:max-w-none lg:px-0"
              >
                <Nudge
                  tone="todo"
                  kick="Co dziś robimy"
                  title={"Podnieś budżet „Telewizory” o\u00a020%"}
                  text="Od tygodnia zakup kosztuje tu o 35% mniej niż średnio na koncie."
                />
              </MockFigure>
            </div>
          }
        />

        <ul className="grid gap-5 lg:grid-cols-2">
          <BentoCard
            kick="Twoja marka"
            title="Panel w barwach Twojej marki"
            text="Twoje kolory, logo i ikona aplikacji na telefonie. Klient widzi swój panel, a agencja daje go klientom pod własną marką."
            media={
              <MockFigure alt="Ten sam panel w trzech markach: każda z własnym kolorem, logo i ikoną aplikacji.">
                <BrandMock />
              </MockFigure>
            }
          />
          <BentoCard
            kick="Połączenia"
            title="Połączenia, które nie wygasają"
            text="Dostęp dajesz tak jak agencji: nasze konto trafia do Twojego Meta Business, Google Ads i Google Analytics. Bez haseł, bez logowania co 60 dni i bez dziury w danych po wygasłym tokenie."
            media={
              <MockFigure alt="Lista połączeń: Meta Ads przez token System User bez daty ważności, Google Ads i Google Analytics 4 przez konto serwisowe, sklep przez API albo plik CSV. Wszystkie połączone na stałe.">
                <ConnectionsMock />
              </MockFigure>
            }
          />
        </ul>
      </div>

      <div className="mt-24 border-t border-line pt-14 sm:mt-32 sm:pt-16">
        <h3 className="max-w-xl text-balance text-[1.45rem] font-light leading-[1.15] tracking-[-0.03em] text-foreground sm:text-[1.7rem]">
          Do tego wszystko, czego potrzebujesz na co dzień
        </h3>
        <ul className="mt-10 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
          {EVERYDAY.map((f) => (
            <li key={f.title} className="flex gap-4">
              <IconTile icon={f.icon} className="h-10 w-10 rounded-[13px]" />
              <div className="min-w-0">
                <h4 className="text-[16px] font-medium tracking-[-0.015em] text-foreground">{f.title}</h4>
                <p className="mt-1 text-pretty text-[14.5px] leading-relaxed text-ink-2">{f.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

// ---- how it works -------------------------------------------------------------

const STEPS: Array<{ title: string; text: string; visual: React.ReactNode; alt: string }> = [
  {
    title: "Podłączasz konta",
    text: "Dodajesz nasze konto do Meta, Google Ads i Analytics, a sprzedaż sklepu podpinamy przez API albo plik CSV. Bez haseł. Panel jest gotowy w kilka dni.",
    visual: <StepConnectMock />,
    alt: "Podłączone źródła: Meta Ads, Google Ads, GA4, sklep i TikTok Ads.",
  },
  {
    title: "Kaleido poznaje Twój rytm",
    text: "Wczytuje historię kont i uczy się, jak wygląda u Ciebie zwykły wtorek, zwykły tydzień i zwykły grudzień. Dzięki temu odróżnia przypadek od problemu.",
    visual: <StepBaselineMock />,
    alt: "Wykres z pasmem zwykłych wartości i jednym dniem, który z niego wypada.",
  },
  {
    title: "Codziennie podpowiada",
    text: "Rano skrót i lista na dziś, przy problemie alert, przed sezonem przypomnienie z planem. Na komputerze, w telefonie i mailem.",
    visual: <StepNudgeMock />,
    alt: "Poranna wiadomość od Kaleido: 2 sprawy na dziś i przypomnienie o Black Friday.",
  },
];

export function Steps() {
  return (
    <Section id="jak-to-dziala" labelledBy="jak-to-dziala-title">
      <SectionIntro id="jak-to-dziala-title" kick="Wdrożenie" title="Jak to działa w 3 krokach" center>
        Bez instalowania czegokolwiek i&nbsp;bez zmian w&nbsp;kampaniach. Kaleido tylko czyta dane.
      </SectionIntro>
      <ol className="mt-12 grid gap-4 md:grid-cols-3 md:gap-5">
        {STEPS.map((s, i) => (
          <li key={s.title} className="glass flex flex-col rounded-[26px] p-6 sm:p-7">
            <MockFigure alt={s.alt} className="flex h-28 flex-col justify-center rounded-[18px] bg-chip px-4">
              {s.visual}
            </MockFigure>
            <span aria-hidden className="mt-6 font-mono text-[13px] tracking-[0.14em] text-ink-3">
              0{i + 1}
            </span>
            <h3 className="mt-2 text-[19px] font-medium tracking-[-0.025em] text-foreground">
              <span className="sr-only">Krok {i + 1}: </span>
              {s.title}
            </h3>
            <p className="mt-2 text-pretty text-[15px] leading-relaxed text-ink-2">{s.text}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

// ---- mid-page call to action --------------------------------------------------

export function DemoBand() {
  return (
    <Section labelledBy="demo-band-title" className="py-8 sm:py-12">
      <div className="glass surface-anchor relative overflow-hidden rounded-[32px] px-6 py-10 sm:px-12 sm:py-14">
        <span
          aria-hidden
          className="sky-blob -right-40 -top-40 h-[420px] w-[560px] opacity-40"
          style={{ ["--blob" as string]: "var(--blob1)" }}
        />
        <div className="relative grid items-center gap-8 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <h2 id="demo-band-title" className="text-balance text-[1.8rem] font-light leading-[1.1] tracking-[-0.04em] sm:text-[2.3rem]">
              Zobacz, jak wygląda poranek z&nbsp;Kaleido
            </h2>
            <p className="mt-3 max-w-xl text-pretty text-[16px] leading-relaxed text-anchor-foreground/70">
              Demo działa od ręki i&nbsp;bez rejestracji, na fikcyjnym sklepie Mediaspec. Kliknij alerty, „Dziś” i&nbsp;reklamy na przykładowych
              danych.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row lg:col-span-5 lg:justify-end">
            <Button asChild size="lg" variant="lime" className="h-[52px] text-base">
              <a href={DEMO_TOUR_HREF}>
                Otwórz demo
                <ArrowRight aria-hidden />
              </a>
            </Button>
            <Button
              asChild
              size="lg"
              className="h-[52px] bg-anchor-foreground/10 text-base text-anchor-foreground shadow-none hover:bg-anchor-foreground/15"
            >
              <a href="#demo">Umów rozmowę</a>
            </Button>
          </div>
        </div>
      </div>
    </Section>
  );
}

// ---- audience -----------------------------------------------------------------

const AUDIENCE: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: Store,
    title: "Sklepy internetowe",
    text: "Kalendarz sezonów, strażnik strony, koszyka i piksela, wynik po reklamach dzień po dniu. Także IdoSell, Shoper i WooCommerce: sprzedaż trafia do panelu przez API albo plik CSV.",
  },
  {
    icon: Megaphone,
    title: "Marki z kampaniami na ruch i kontakty",
    text: "Kliknięcia, wizyty i działania na stronie, np. formularz czy telefon. Alerty i „Dlaczego spadło?” działają na ruchu, bez wskaźników sprzedaży, których nie masz.",
  },
  {
    icon: Handshake,
    title: "Agencje i freelancerzy",
    text: "Panel w Twojej marce dla każdego klienta, alert, zanim klient zadzwoni, i mniej ręcznych raportów. Warunki partnerskie na życzenie.",
  },
];

export function Audience() {
  return (
    <Section id="dla-kogo" labelledBy="dla-kogo-title">
      <SectionIntro id="dla-kogo-title" kick="Dla kogo" title="Dla każdego, kto płaci za reklamy i chce wiedzieć, co z tego ma" />
      <ul className="mt-10 grid gap-4 md:grid-cols-3 md:gap-5">
        {AUDIENCE.map((a) => (
          <li key={a.title} className="glass rounded-[26px] p-6 sm:p-7">
            <IconTile icon={a.icon} />
            <h3 className="mt-5 text-[19px] font-medium tracking-[-0.025em] text-foreground">{a.title}</h3>
            <p className="mt-2 text-pretty text-[15px] leading-relaxed text-ink-2">{a.text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---- final call to action -----------------------------------------------------

const NEXT_STEPS = [
  "Odpisujemy w ciągu 1 dnia roboczego",
  "15 minut rozmowy: pokazujemy asystenta i odpowiadamy na pytania",
  "Jeśli Kaleido do Ciebie pasuje, podpinamy konta, a panel działa w kilka dni",
];

export function FinalCta() {
  return (
    <Section id="demo" labelledBy="demo-title" className="pb-20 sm:pb-28">
      <span
        aria-hidden
        className="sky-blob -left-40 top-10 -z-10 h-[560px] w-[680px] opacity-70"
        style={{ ["--blob" as string]: "var(--blob3)" }}
      />
      <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-12">
        <div className="lg:col-span-5">
          <SectionIntro
            id="demo-title"
            kick="Porozmawiajmy"
            title={
              <>
                Umów <span className="whitespace-nowrap">15-minutową</span> rozmowę
              </>
            }
          >
            Pokażemy, co asystent robi na co dzień, i&nbsp;powiemy, czego potrzeba, żeby działał u&nbsp;Ciebie. Wolisz najpierw sam sprawdzić?{" "}
            <a href={DEMO_TOUR_HREF} className={TEXT_LINK}>
              Demo jest otwarte
            </a>
            .
          </SectionIntro>
          <ol className="mt-7 space-y-3">
            {NEXT_STEPS.map((step, i) => (
              <li key={step} className="flex items-start gap-3 text-[15px] leading-snug text-ink-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-chip font-mono text-[12px] text-foreground">
                  {i + 1}
                </span>
                <span className="pt-1">{step}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="glass glass-blur rounded-[30px] p-6 sm:p-9 lg:col-span-7">
          <DemoForm
            budgetOptions={BUDGET_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            limits={LEAD_LIMITS}
            honeypotField={HONEYPOT_FIELD}
          />
        </div>
      </div>
    </Section>
  );
}

// ---- footer -------------------------------------------------------------------

export function LandingFooter({ loginHref }: { loginHref: string }) {
  const links = [
    { href: DEMO_TOUR_HREF, label: "Demo" },
    { href: "/privacy", label: "Polityka prywatności" },
    { href: "/terms", label: "Warunki korzystania" },
    { href: loginHref, label: "Zaloguj" },
  ];
  return (
    <footer className="mx-auto w-full max-w-6xl px-4 pb-10 sm:px-6">
      <div className="flex flex-col gap-6 border-t border-line pt-8 md:flex-row md:items-center md:justify-between">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[14px] text-ink-3">
          <KaleidoLogo />
          <span aria-hidden>·</span>
          <span>
            by{" "}
            <a href={AGENCY_URL} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
              patoagencja
            </a>
          </span>
        </p>
        <nav aria-label="Stopka">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[14px]">
            {links.map((l) => (
              <li key={l.label}>
                <a href={l.href} className="text-ink-2 underline-offset-4 transition-colors hover:text-foreground hover:underline">
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}

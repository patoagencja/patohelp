import {
  ArrowRight,
  CalendarCheck,
  Check,
  FileSpreadsheet,
  FlaskConical,
  Handshake,
  KeyRound,
  Layers,
  LayoutDashboard,
  Megaphone,
  MessageCircleQuestion,
  MonitorPlay,
  PlugZap,
  Smartphone,
  Sparkles,
  Store,
  Table2,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Ping } from "@/components/ui/primitives";
import { BUDGET_OPTIONS, HONEYPOT_FIELD, LEAD_LIMITS } from "@/lib/landing/lead";
import { cn } from "@/lib/utils";

import { DemoForm } from "./demo-form";
import { BrowserFrame, PhoneFrame } from "./frames";
import { KaleidoLogo } from "./logo";
import { Section, SectionIntro } from "./section-intro";
import { SHOTS } from "./shots";

const AGENCY_URL = "https://patoagencja.com";
const TEXT_LINK = "font-medium text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground";

/** Round icon tile in the login page's benefit style. */
function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-[15px] bg-lime-soft text-positive", className)}>
      <Icon className="h-5 w-5" aria-hidden />
    </span>
  );
}

// ---- hero ---------------------------------------------------------------------

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="mx-auto w-full max-w-6xl px-4 pb-16 pt-10 sm:px-6 sm:pb-24 sm:pt-20">
      <div className="mx-auto max-w-3xl text-center">
        <p className="inline-flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-full bg-chip px-4 py-1.5 text-[13px] font-medium text-ink-2">
          <Ping tone="lime" still />
          Meta Ads · Google Ads · GA4 · sprzedaż sklepu
        </p>
        <h1
          id="hero-title"
          className="mt-6 text-balance text-[2.55rem] font-light leading-[1.03] tracking-[-0.05em] text-foreground sm:text-[3.6rem] lg:text-[4.35rem]"
        >
          Wyniki reklam, które zrozumiesz{" "}
          <span className="whitespace-nowrap bg-[linear-gradient(transparent_62%,hsl(var(--lime)/0.6)_62%)] px-1 dark:bg-[linear-gradient(transparent_62%,hsl(var(--lime)/0.32)_62%)]">
            w&nbsp;30&nbsp;sekund
          </span>
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-pretty text-[17px] leading-relaxed text-ink-2 sm:text-[19px]">
          Meta Ads, Google Ads, Google Analytics 4 i&nbsp;sprzedaż sklepu w&nbsp;jednym panelu, po polsku. Bez pięciu logowań i&nbsp;ręcznie
          uzupełnianych Exceli. Codziennie krótkie podsumowanie AI, a&nbsp;gdy coś przestaje działać&nbsp;- alert, zanim mały problem zrobi się
          duży.
        </p>
        <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <Button asChild size="lg" className="h-[52px] text-base">
            <a href="/demo-full">
              Zobacz demo na żywo
              <ArrowRight aria-hidden />
            </a>
          </Button>
          <Button asChild size="lg" variant="chip" className="h-[52px] text-base">
            <a href="#demo">Umów 15-min rozmowę</a>
          </Button>
        </div>
        <p className="mt-4 text-[13px] text-ink-3">
          Demo działa od ręki i&nbsp;bez rejestracji&nbsp;- na fikcyjnym sklepie z&nbsp;przykładowymi danymi.
        </p>
      </div>

      <BrowserFrame
        shot={SHOTS.overview}
        label="Przegląd · dane przykładowe"
        priority
        sizes="(min-width: 1152px) 1104px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 32px)"
        className="mx-auto mt-12 max-w-[69rem] sm:mt-16"
      />
      <p className="mt-6 text-center text-[14px] text-ink-3">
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
    icon: Layers,
    title: "5 paneli, 5 logowań",
    text: "Meta, Google Ads, Analytics, panel sklepu i arkusz. Każdy liczy po swojemu i każdy wymaga osobnego logowania.",
  },
  {
    icon: Table2,
    title: "Excel uzupełniany ręcznie",
    text: "Ktoś codziennie przepisuje wydatki i sprzedaż do arkusza. Jedna literówka\u00a0- i wnioski są złe.",
  },
  {
    icon: MessageCircleQuestion,
    title: "Raporty dla wtajemniczonych",
    text: "CPM, CTR, ROAS, CPA… Raport rozumie tylko marketer, a właściciel chce wiedzieć jedno: ile wydaliśmy i czy się opłaciło.",
  },
];

export function Problem() {
  return (
    <Section id="problem" labelledBy="problem-title">
      <SectionIntro id="problem-title" kick="Znasz to?" title="Wyniki reklam są dziś rozrzucone po pięciu panelach" />
      <ul className="mt-10 grid gap-4 md:grid-cols-3 md:gap-5">
        {PAINS.map((p) => (
          <li key={p.title} className="glass rounded-[26px] p-6 sm:p-7">
            <IconTile icon={p.icon} className="bg-negative-soft text-negative" />
            <h3 className="mt-5 text-[19px] font-medium tracking-[-0.025em] text-foreground">{p.title}</h3>
            <p className="mt-2 text-pretty text-[15px] leading-relaxed text-ink-2">{p.text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---- features -----------------------------------------------------------------

function Spotlight({
  kick,
  title,
  text,
  points,
  media,
  layout = "media-right",
}: {
  kick: string;
  title: string;
  text: string;
  points: string[];
  media: React.ReactNode;
  /**
   * lg+: the picture beside the text, or "wide" - the text on top and the
   * picture across the whole column (a table that is unreadable at half size).
   */
  layout?: "media-right" | "media-left" | "wide";
}) {
  const heading = (
    <>
      <p className="kick">{kick}</p>
      <h3 className="mt-3 text-balance text-[1.6rem] font-light leading-[1.12] tracking-[-0.035em] text-foreground sm:text-[2rem]">
        {title}
      </h3>
    </>
  );
  const body = (
    <>
      <p className="text-pretty text-[16px] leading-relaxed text-ink-2">{text}</p>
      <ul className="mt-5 space-y-2.5">
        {points.map((point) => (
          <li key={point} className="flex gap-3 text-[15px] leading-snug text-ink-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden />
            <span>{point}</span>
          </li>
        ))}
      </ul>
    </>
  );

  if (layout === "wide") {
    return (
      <div>
        <div className="grid gap-x-12 gap-y-4 lg:grid-cols-12">
          <div className="lg:col-span-5">{heading}</div>
          <div className="lg:col-span-7 lg:pt-7">{body}</div>
        </div>
        <div className="mt-8 min-w-0 sm:mt-10">{media}</div>
      </div>
    );
  }
  const mediaLeft = layout === "media-left";
  return (
    <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
      <div className={cn("lg:col-span-5", mediaLeft && "lg:order-2")}>
        {heading}
        <div className="mt-4">{body}</div>
      </div>
      <div className={cn("min-w-0 lg:col-span-7", mediaLeft && "lg:order-1")}>{media}</div>
    </div>
  );
}

const FEATURES: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: LayoutDashboard,
    title: "Przegląd w 30 sekund",
    text: "Najważniejsze liczby okresu, jedno zdanie o tym, co się zmieniło, i kampanie, na które idą pieniądze.",
  },
  {
    icon: Sparkles,
    title: "Podsumowanie AI codziennie rano",
    text: "Kilka zdań po polsku: co zmieniło się przez tydzień, co warto zauważyć i co omówić. Bez żargonu.",
  },
  {
    icon: FlaskConical,
    title: "Testy kreacji po ludzku",
    text: "Która reklama w teście sprzedaje lepiej: wygrywa, przegrywa, męczy się albo jest za wcześnie na ocenę.",
  },
  {
    icon: MonitorPlay,
    title: "Prezentacja dla zarządu",
    text: "Jednym kliknięciem panel zamienia się w pokaz na telewizor lub projektor. Przegląd zapiszesz też jako PDF.",
  },
  {
    icon: FileSpreadsheet,
    title: "Eksport do Excela",
    text: "Każdą tabelę pobierzesz do Excela\u00a0- z polskimi znakami i przecinkami tam, gdzie trzeba.",
  },
  {
    icon: KeyRound,
    title: "Link z hasłem",
    text: "Dostęp dla szefa, wspólnika czy księgowej bez zakładania kont: jeden link i hasło.",
  },
];

export function Features() {
  return (
    <Section id="funkcje" labelledBy="funkcje-title">
      <SectionIntro id="funkcje-title" kick="Co jest w środku" title="Odpowiedzi zamiast kolumn">
        Każdy ekran Kaleido odpowiada na konkretne pytanie&nbsp;- po polsku, bez skrótów, które trzeba sprawdzać w&nbsp;słowniku.
      </SectionIntro>

      <div className="mt-14 space-y-20 sm:mt-16 sm:space-y-28">
        <Spotlight
          kick="Sprzedaż i wynik dzień po dniu"
          title="Ile zostaje po reklamach, dzień po dniu"
          text="Przychód sklepu minus wszystkie reklamy, każdego dnia, obok tego samego dnia rok temu. Arkusz, który ktoś uzupełniał ręcznie, liczy się sam."
          points={[
            "Sprzedaż prosto ze sklepu\u00a0- przez API albo plik CSV",
            "Porównanie z zeszłym rokiem: ta sama data albo ten sam dzień tygodnia",
            "Koszty z kanałów bez integracji, np. Pinterest, wklejasz prosto z arkusza",
          ]}
          layout="wide"
          media={
            <BrowserFrame
              shot={SHOTS.dailyNet}
              label="Wynik dzień po dniu · dane przykładowe"
              sizes="(min-width: 1152px) 1104px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 32px)"
            />
          }
        />
        <Spotlight
          kick="Alerty i strażnik sklepu"
          title="Wiesz, że coś nie działa, zanim stracisz dzień sprzedaży"
          text={
            "Codziennie porównujemy wyniki z poprzednimi tygodniami. Co 5 minut sprawdzamy, czy strona działa, a w ciągu dnia co pół godziny\u00a0- czy spływają dane z Analytics, działa koszyk i piksel Meta."
          }
          points={[
            "Każdy alert zwykłymi słowami: co się stało, dlaczego to ważne, co sprawdzić",
            "Pilne sprawy trafiają też na e-mail",
          ]}
          layout="media-left"
          media={
            <BrowserFrame
              shot={SHOTS.alerts}
              label="Alerty · dane przykładowe"
              className="mx-auto max-w-[36rem]"
              sizes="(min-width: 1024px) 576px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 32px)"
            />
          }
        />
        <Spotlight
          kick="Dziś, w telefonie"
          title="Rano jedno spojrzenie i wiesz, co się dzieje"
          text="Jak poszedł wczorajszy dzień na tle zwykłego, co wymaga uwagi, co dziś robimy i co sprawdziło się najlepiej."
          points={["Na jednym ekranie telefonu, bez szukania po zakładkach", "Kaleido dodasz do ekranu początkowego jak aplikację"]}
          media={<PhoneFrame shot={SHOTS.todayPhone} sizes="296px" />}
        />
      </div>

      <ul className="mt-20 grid gap-4 sm:mt-28 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
        {FEATURES.map((f) => (
          <li key={f.title} className="glass rounded-[26px] p-6 sm:p-7">
            <IconTile icon={f.icon} />
            <h3 className="mt-5 text-[18px] font-medium tracking-[-0.02em] text-foreground">{f.title}</h3>
            <p className="mt-2 text-pretty text-[15px] leading-relaxed text-ink-2">{f.text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---- integrations -------------------------------------------------------------

const SOURCES = ["Meta Ads", "Google Ads", "Google Analytics 4", "TikTok Ads", "Sklep: API lub plik CSV"];

export function Integrations() {
  return (
    <Section id="integracje" labelledBy="integracje-title" className="py-12 sm:py-16">
      <div className="glass rounded-[30px] px-6 py-9 text-center sm:px-10 sm:py-12">
        <h2 id="integracje-title" className="kick">
          Działa z
        </h2>
        <ul className="mt-5 flex flex-wrap justify-center gap-2.5">
          {SOURCES.map((s) => (
            <li key={s} className="rounded-full border border-line bg-chip px-4 py-2 text-[15px] font-medium text-foreground">
              {s}
            </li>
          ))}
        </ul>
        <p className="mx-auto mt-5 max-w-2xl text-pretty text-[15px] leading-relaxed text-ink-2">
          Konta łączysz przez oficjalne połączenia Meta, Google i&nbsp;TikTok&nbsp;- bez podawania haseł. Sprzedaż sklepu trafia do panelu przez
          API albo plik CSV.
        </p>
      </div>
    </Section>
  );
}

// ---- how it works -------------------------------------------------------------

const STEPS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: PlugZap,
    title: "Podpinamy konta\u00a0- bez haseł",
    text: "Łączysz konta reklamowe i Analytics przez oficjalne połączenia Meta i Google. Nikomu nie przekazujesz haseł.",
  },
  {
    icon: CalendarCheck,
    title: "Panel gotowy w kilka dni",
    text: "Podpinamy sprzedaż sklepu, ustawiamy cele i alerty. Dostajesz gotowy panel, nie instrukcję obsługi.",
  },
  {
    icon: Smartphone,
    title: "Codziennie wiesz, co się dzieje",
    text: "Przegląd, podsumowanie AI i alerty\u00a0- na komputerze i w telefonie.",
  },
];

export function Steps() {
  return (
    <Section id="jak-to-dziala" labelledBy="jak-to-dziala-title">
      <SectionIntro id="jak-to-dziala-title" kick="Jak to działa" title="Trzy kroki i panel pracuje za Ciebie" center />
      <ol className="mt-10 grid gap-4 md:grid-cols-3 md:gap-5">
        {STEPS.map((s, i) => (
          <li key={s.title} className="glass relative rounded-[26px] p-6 sm:p-7">
            <div className="flex items-center justify-between">
              <IconTile icon={s.icon} />
              <span aria-hidden className="font-mono text-[13px] tracking-[0.14em] text-ink-3">
                0{i + 1}
              </span>
            </div>
            <h3 className="mt-5 text-[19px] font-medium tracking-[-0.025em] text-foreground">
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

// ---- audience -----------------------------------------------------------------

const AUDIENCE: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: Store,
    title: "Sklepy internetowe",
    text: "Sprzedaż, wynik po reklamach i strażnik sklepu. Także sklepy na IdoSell, Shoper czy WooCommerce\u00a0- sprzedaż trafia do panelu przez API albo plik CSV.",
  },
  {
    icon: Megaphone,
    title: "Marki z kampaniami na ruch i kontakty",
    text: "Kliknięcia, wizyty i działania na stronie, np. wysłany formularz czy kliknięty numer telefonu. Bez wskaźników sprzedaży, których nie masz.",
  },
  {
    icon: Handshake,
    title: "Agencje i freelancerzy",
    text: "Daj klientom czytelny panel zamiast ręcznych raportów. Odsprzedaż na warunkach partnerskich, branding na życzenie.",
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
  "15 minut rozmowy: pokazujemy panel i odpowiadamy na pytania",
  "Jeśli Kaleido do Ciebie pasuje, podpinamy konta",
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
            Zostaw e-mail, a odezwiemy się, żeby umówić termin. Wolisz najpierw sam sprawdzić?{" "}
            <a href="/demo-full" className={TEXT_LINK}>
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
    { href: "/demo-full", label: "Demo" },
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

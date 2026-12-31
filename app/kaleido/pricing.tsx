import { Check } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PARTNER_PRICING_NOTE, PLANS, type Plan } from "@/lib/landing/plans";
import { plPlural } from "@/lib/dashboard/story";
import { cn, formatPlnWhole } from "@/lib/utils";

import { DEMO_TOUR_HREF } from "./demo-links";
import { Section, SectionIntro } from "./section-intro";

/** "12 miesięcy", "1 miesiąc", "3 miesiące". */
export function monthsText(n: number): string {
  return `${n} ${plPlural(n, "miesiąc", "miesiące", "miesięcy")}`;
}

function PriceRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t border-line py-3 first:border-t-0">
      <dt className="text-[15px] text-ink-2">{label}</dt>
      <dd className="ml-auto text-right text-[15px] font-medium text-foreground">
        {value}
        {note ? <span className="block text-[13px] font-normal text-ink-3">{note}</span> : null}
      </dd>
    </div>
  );
}

function PlanCard({ plan, highlight }: { plan: Plan; highlight: boolean }) {
  const titleId = `plan-${plan.id}`;
  return (
    <article
      aria-labelledby={titleId}
      className={cn("glass flex flex-col rounded-[30px] p-6 sm:p-9", highlight && "shadow-lime-ring")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id={titleId} className="text-[24px] font-medium tracking-[-0.03em] text-foreground">
            {plan.name}
          </h3>
          <p className="mt-1 text-[15px] text-ink-2">{plan.tagline}</p>
        </div>
        {plan.spendBand ? (
          <span className="rounded-full bg-chip px-3.5 py-1.5 text-[13px] font-medium text-foreground">
            Budżet reklamowy: {plan.spendBand}
          </span>
        ) : null}
      </div>

      <p className="mt-7 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-[3.25rem] font-light leading-none tracking-[-0.05em] text-foreground sm:text-[3.75rem]">
          {formatPlnWhole(plan.monthlyMinorUnits)}
        </span>
        <span className="text-[16px] text-ink-2">netto / miesiąc</span>
      </p>

      <dl className="mt-6">
        {plan.setupMinorUnits > 0 ? (
          <PriceRow label="Wdrożenie, jednorazowo" value={`${formatPlnWhole(plan.setupMinorUnits)} netto`} />
        ) : null}
        <PriceRow label="Umowa" value={monthsText(plan.contractMonths)} />
        {plan.annualPrepayMinorUnits !== undefined ? (
          <PriceRow
            label="Albo płatność z góry za rok"
            value={`${formatPlnWhole(plan.annualPrepayMinorUnits)} netto`}
            note={`zamiast ${formatPlnWhole(12 * plan.monthlyMinorUnits)} przy płatności co miesiąc`}
          />
        ) : null}
      </dl>

      <ul className="mt-4 space-y-3 border-t border-line pt-6">
        {plan.features.map((feature) => (
          <li key={feature} className="flex gap-3 text-[15px] leading-snug text-ink-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden />
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      {/* Side by side when they fit, stacked in a narrow card (phones, tiers);
          at the bottom, so the buttons of cards side by side line up. */}
      <div className="mt-auto flex flex-wrap gap-2.5 pt-8">
        <Button asChild size="pill" className="grow basis-44">
          <a href="#demo">Umów 15-min rozmowę</a>
        </Button>
        <Button asChild size="pill" variant="chip" className="grow basis-44">
          <a href={DEMO_TOUR_HREF}>Zobacz demo</a>
        </Button>
      </div>
    </article>
  );
}

/**
 * Cennik, straight from PLANS (lib/landing/plans.ts): one plan is a single
 * centred card; two or three sit side by side, each naming its spend band.
 */
export function Pricing() {
  const single = PLANS.length === 1;
  return (
    <Section id="cennik" labelledBy="cennik-title">
      <span
        aria-hidden
        className="sky-blob left-1/2 top-24 -z-10 h-[620px] w-[760px] -translate-x-1/2 opacity-60"
        style={{ ["--blob" as string]: "var(--blob1)" }}
      />
      <SectionIntro id="cennik-title" kick="Cennik" title={single ? "Jeden plan, jasne zasady" : "Plan na miarę budżetu reklamowego"} center>
        {single
          ? "Bez dopłat za funkcje i bez okrojonych wersji. Ceny netto."
          : "Cena zależy od tego, ile miesięcznie wydajesz na reklamy. Ceny netto."}
      </SectionIntro>
      <div
        className={cn(
          "mt-10 grid gap-5",
          single ? "mx-auto max-w-xl" : PLANS.length === 2 ? "mx-auto max-w-4xl md:grid-cols-2" : "lg:grid-cols-3"
        )}
      >
        {PLANS.map((plan) => (
          <PlanCard key={plan.id} plan={plan} highlight={single || plan.featured === true} />
        ))}
      </div>
      <p className="mt-7 text-center text-[15px] text-ink-2">
        {PARTNER_PRICING_NOTE}{" "}
        <a href="#demo" className="font-medium text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground">
          Napisz do nas
        </a>
      </p>
    </Section>
  );
}

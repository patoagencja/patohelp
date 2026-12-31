import { ArrowRightLeft, CircleCheck, Lightbulb } from "lucide-react";

import { InfoTip } from "@/components/dashboard/info-tip";
import { ShowMoreList } from "@/components/dashboard/show-more-list";
import {
  formatPrice,
  formatZl,
  WASTE_THRESHOLDS,
  type WasteEntry,
  type WasteResult,
} from "@/lib/budget-waste/analyze";
import { AD_PROVIDER_LABEL, type AdProvider } from "@/lib/types";

// "Gdzie przepalamy budżet": a calm list, not an alarm. No red, no warning
// icons - the client should read it as "here is where the money could work
// harder", with the next step right under each line. The one accent is the
// brand's own (lime) on the reallocation suggestion, the thing to act on.
// `lang` is for the public demo's English (the result itself comes translated).

type Lang = "pl" | "en";

const providerLabel = (channel: string) => AD_PROVIDER_LABEL[channel as AdProvider] ?? channel;

function levelLabel(e: WasteEntry, lang: Lang): string {
  if (lang === "en") return e.level === "campaign" ? "Campaign" : e.channel === "meta_ads" ? "Ad set" : "Ad group";
  if (e.level === "campaign") return "Kampania";
  return e.channel === "meta_ads" ? "Zestaw reklam" : "Grupa reklam";
}

const sharePct = (share: number) => `${Math.max(1, Math.round(share * 100))}%`;

/** The ⓘ: what gets on the list, in a few lines (the bubble is narrow). */
function howWeCount(metric: WasteResult["metric"], lang: Lang): string {
  const t = WASTE_THRESHOLDS;
  if (lang === "en") {
    return (
      `Campaigns and ad sets with at least ${Math.round(t.minShare * 100)}% of the period's budget (min. ${formatZl(t.minSpend)}) ` +
      `that pay at least ${String(t.worseRatio).replace(".", ",")}× more per ${metric === "cpa" ? "conversion (a purchase or another action Meta or Google counts)" : "click"} ` +
      `than the rest of the same platform (an ad set: the rest of its campaign), with enough data not to be chance. ` +
      `Reach, video and brand campaigns are left out. ` +
      `A move: at most ${Math.round(t.moveShareOfSource * 100)}% of the weaker campaign's daily spend ` +
      `and +${Math.round(t.maxIncreaseOfTarget * 100)}% for the stronger one.`
    );
  }
  const pays =
    metric === "cpa"
      ? "płacą za konwersję (zakup lub inne działanie liczone przez Meta lub Google)"
      : "płacą za kliknięcie";
  return (
    `Kampanie i zestawy z co najmniej ${Math.round(t.minShare * 100)}% budżetu okresu (min. ${formatZl(t.minSpend)}), ` +
    `które ${pays} co najmniej ${String(t.worseRatio).replace(".", ",")}× więcej niż reszta tej samej platformy ` +
    `(zestaw: reszta jego kampanii), przy dość danych, żeby to nie był przypadek. ` +
    `Pomijamy kampanie zasięgowe, wideo i na własną markę. ` +
    `Przesunięcie: najwyżej ${Math.round(t.moveShareOfSource * 100)}% dziennych wydatków słabszej kampanii ` +
    `i +${Math.round(t.maxIncreaseOfTarget * 100)}% dla mocniejszej.`
  );
}

function Entry({ e, lang }: { e: WasteEntry; lang: Lang }) {
  const en = lang === "en";
  const what = en ? (e.metric === "cpa" ? "conversion" : "click") : e.metric === "cpa" ? "konwersja" : "kliknięcie";
  return (
    <li className="rounded-[22px] bg-chip p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-6">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-2">
            <span className="inline-flex h-[22px] shrink-0 items-center rounded-full bg-chip px-2 text-[11.5px] font-medium text-ink-2">
              {providerLabel(e.channel)}
            </span>
            <span>{levelLabel(e, lang)}</span>
            {e.level === "adset" ? (
              <span className="min-w-0 truncate text-ink-3" title={e.campaignName}>
                {en ? <>in campaign &ldquo;{e.campaignName}&rdquo;</> : <>w kampanii „{e.campaignName}”</>}
              </span>
            ) : null}
          </p>
          <p className="mt-2 break-words text-[15px] font-medium leading-snug">{e.name}</p>
        </div>
        <p className="flex shrink-0 items-baseline gap-2 sm:block sm:text-right">
          <span className="block text-[20px] font-light leading-none tracking-[-0.03em] tabular-nums">
            {formatZl(e.spend)}
          </span>
          <span className="mt-1 block text-[12.5px] leading-tight text-ink-3 tabular-nums">
            {sharePct(e.share)} {en ? "of the period's budget" : "budżetu okresu"}
          </span>
        </p>
      </div>

      <p className="mt-3 max-w-3xl text-[14px] leading-relaxed text-ink-2 tabular-nums">{e.fact}</p>
      <p className="mt-2 flex max-w-3xl items-start gap-2.5 text-[14px] leading-relaxed text-foreground">
        <Lightbulb aria-hidden className="mt-[3px] h-4 w-4 shrink-0 text-ink-3" />
        <span>{e.action}</span>
      </p>

      {e.move ? (
        // Dark: the soft brand tint all but vanishes on the chip row, so a
        // faint wash of the brand colour itself marks the step instead.
        <div className="mt-3.5 flex items-start gap-2.5 rounded-[18px] bg-lime-soft/70 p-3 dark:bg-lime/[0.12] sm:gap-3 sm:p-3.5">
          <span
            aria-hidden
            className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px] bg-lime text-lime-foreground sm:h-8 sm:w-8 sm:rounded-[10px]"
          >
            <ArrowRightLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.2} />
          </span>
          {en ? (
            <p className="min-w-0 text-[14px] leading-relaxed text-foreground tabular-nums">
              <span className="font-semibold">Move about {formatZl(e.move.dailyAmount)} a day</span> to the campaign{" "}
              <span className="break-words font-medium">&ldquo;{e.move.toName}&rdquo;</span> - a {what} costs{" "}
              {formatPrice(e.move.toCost)} on average there.
              <span className="mt-0.5 block text-[13px] text-ink-3">
                That&rsquo;s about +{Math.max(1, Math.round(e.move.toIncrease * 100))}% of its daily spend. Judge the
                result after a week - that&rsquo;s how long learning usually takes after a budget change.
              </span>
            </p>
          ) : (
            <p className="min-w-0 text-[14px] leading-relaxed text-foreground tabular-nums">
              <span className="font-semibold">Przenieś ok. {formatZl(e.move.dailyAmount)} dziennie</span> do
              kampanii <span className="break-words font-medium">„{e.move.toName}”</span> - tam {what} kosztuje średnio{" "}
              {formatPrice(e.move.toCost)}.
              <span className="mt-0.5 block text-[13px] text-ink-3">
                To ok. +{Math.max(1, Math.round(e.move.toIncrease * 100))}% jej dziennych wydatków. Wynik oceń po
                tygodniu - tyle zwykle trwa nauka po zmianie budżetu.
              </span>
            </p>
          )}
        </div>
      ) : null}
    </li>
  );
}

export function BudgetWaste({
  result,
  rangeLabel,
  lang = "pl",
}: {
  result: WasteResult;
  rangeLabel: string;
  lang?: Lang;
}) {
  // Nothing big enough or with enough data to judge: say nothing at all.
  if (result.status === "insufficient") return null;

  const en = lang === "en";
  const kicker = `${en ? "Budget" : "Budżet"} · ${rangeLabel.toLowerCase()}`;
  const info = howWeCount(result.metric, lang);
  const infoLabel = en ? "where the budget is wasted" : "gdzie przepalamy budżet";

  if (result.status === "clean") {
    return (
      <section aria-labelledby="budget-waste-heading" className="glass min-w-0 rounded-glass p-5 sm:p-6">
        <div className="flex items-start gap-3.5">
          <span
            aria-hidden
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-lime text-lime-foreground"
          >
            <CircleCheck className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0">
            <p className="kick">{kicker}</p>
            <div className="mt-1 flex items-center gap-1.5">
              <h2 id="budget-waste-heading" className="text-[17px] font-medium tracking-[-0.02em]">
                {en ? "The budget works evenly" : "Budżet pracuje równo"}
              </h2>
              <InfoTip label={infoLabel} text={info} lang={lang} />
            </div>
            <p className="mt-1 text-[14px] leading-relaxed text-ink-2">
              {en
                ? "No campaign with a bigger share of the budget clearly lags behind the rest of its platform."
                : "Żadna kampania z większą częścią budżetu nie odstaje wyraźnie od reszty swojej platformy."}
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="budget-waste-heading" className="glass min-w-0 rounded-glass p-6 sm:p-7">
      <p className="kick">{kicker}</p>
      <div className="mt-2 flex items-center gap-1.5">
        <h2 id="budget-waste-heading" className="text-[22px] font-medium tracking-[-0.03em]">
          {en ? "Where the budget is being wasted" : "Gdzie przepalamy budżet"}
        </h2>
        <InfoTip label={infoLabel} text={info} lang={lang} />
      </div>
      <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-ink-2 tabular-nums">{result.summary}</p>
      {/* Biggest excess first; past three the rest waits one click away so
          the section stays short (all rows still print). */}
      <ShowMoreList
        initial={3}
        className="mt-5 space-y-2.5"
        moreLabel={en ? "Show all" : undefined}
        lessLabel={en ? "Show less" : undefined}
      >
        {result.entries.map((e) => (
          <Entry key={e.key} e={e} lang={lang} />
        ))}
      </ShowMoreList>
      <p className="mt-4 max-w-3xl text-[12.5px] leading-relaxed text-ink-3">
        {en
          ? "We only compare within one platform. A campaign with a different goal can naturally cost differently - treat this as a hint, not a verdict."
          : "Porównujemy tylko w obrębie jednej platformy. Kampania o innym celu może mieć naturalnie inne koszty - traktuj to jako podpowiedź, nie wyrok."}
      </p>
    </section>
  );
}

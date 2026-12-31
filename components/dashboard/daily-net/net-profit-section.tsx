import { ChevronDown } from "lucide-react";

import { SectionHeader } from "@/components/ui/page-header";
import {
  coverageText,
  formulaText,
  methodNotes,
  type NetProfitView,
  pctPl,
} from "@/lib/net-profit/calc";
import type { NetProfitData } from "@/lib/net-profit/types";
import { cn, formatPlnWhole } from "@/lib/utils";

import { CampaignProfitSlot, ProductProfitCard, YearAgoLine } from "./net-profit-breakdown";
import { type MarginsSaver, NetProfitSettingsPanel, type SettingsSaver } from "./net-profit-settings";

// "Zysk netto" on Wynik dzień po dniu (lib/net-profit/calc.ts): the period's
// net profit, where each złoty of revenue went, and the settings behind it.
// Shops only - the page itself is shops-only, and the loader builds nothing
// for anyone else. Server component; the settings panel is the client part.

interface Step {
  key: string;
  label: string;
  /** Grosze; costs positive. */
  value: number;
  kind: "total" | "cost" | "result";
}

const signedMoney = (minor: number) => `${minor < 0 ? "−" : ""}${formatPlnWhole(Math.abs(minor))}`;

/**
 * Where the revenue went, as a horizontal waterfall: the revenue bar, each
 * cost taken off the end of what is left, and what stays. One neutral hue
 * for costs, the page's lime for the profit (red for a loss) - every row
 * carries its label and amount, so nothing rests on colour alone.
 */
function Waterfall({ view }: { view: NetProfitView }) {
  const t = view.total;
  const s = view.settings;
  const steps: Step[] = [
    { key: "revenue", label: "Przychód ze sklepu", value: t.revenue, kind: "total" },
    ...(t.vat ? [{ key: "vat", label: `VAT (${pctPl(s.vatPct)})`, value: t.vat, kind: "cost" as const }] : []),
    { key: "goods", label: "Koszt towaru", value: t.productCost, kind: "cost" },
    ...(t.returns ? [{ key: "returns", label: `Zwroty (${pctPl(s.returnPct)})`, value: t.returns, kind: "cost" as const }] : []),
    ...(t.fees ? [{ key: "fees", label: `Prowizje płatności (${pctPl(s.feePct)})`, value: t.fees, kind: "cost" as const }] : []),
    { key: "ads", label: "Reklamy", value: t.ads, kind: "cost" },
    { key: "net", label: t.net < 0 ? "Strata" : "Zostaje", value: t.net, kind: "result" },
  ];
  // The axis runs from the loss (if any) to the revenue.
  const lo = Math.min(0, t.net);
  const hi = Math.max(t.revenue, 1);
  const span = hi - lo;
  const pos = (v: number) => ((v - lo) / span) * 100;
  let cursor = t.revenue;
  const share = (v: number) => (t.revenue > 0 ? `${((Math.abs(v) / t.revenue) * 100).toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%` : "");

  return (
    <ul className="space-y-2.5" aria-label="Na co poszedł przychód">
      {steps.map((step) => {
        let left = 0;
        let width = 0;
        if (step.kind === "total") {
          left = pos(0);
          width = pos(step.value) - left;
        } else if (step.kind === "cost") {
          left = pos(cursor - step.value);
          width = pos(cursor) - left;
          cursor -= step.value;
        } else {
          left = pos(Math.min(0, step.value));
          width = pos(Math.max(0, step.value)) - left;
        }
        const result = step.kind === "result";
        return (
          <li
            key={step.key}
            className={cn(
              "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[11rem_minmax(0,1fr)_9rem]",
              result && "border-t border-line pt-2.5"
            )}
          >
            <span className={cn("min-w-0 truncate text-[13.5px]", result ? "font-semibold text-foreground" : "text-ink-2")}>
              {step.kind === "cost" ? <span aria-hidden className="mr-1 text-ink-3">−</span> : null}
              {result ? <span aria-hidden className="mr-1 text-ink-3">=</span> : null}
              {step.label}
            </span>
            <span
              aria-hidden
              title={`${step.label}: ${signedMoney(step.kind === "cost" ? -step.value : step.value)}`}
              className="relative order-3 col-span-2 h-2.5 rounded-full bg-chip sm:order-none sm:col-span-1"
            >
              <span
                className={cn(
                  "absolute inset-y-0 min-w-[3px] rounded-full",
                  step.kind === "total" ? "bg-ink-2" : step.kind === "cost" ? "bg-chart-muted" : step.value < 0 ? "bg-negative" : "bg-lime"
                )}
                style={{ left: `${left}%`, width: `${Math.max(0, width)}%` }}
              />
              {lo < 0 ? (
                // A loss runs left of zero: mark where zero is on every row.
                <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-ink-3" style={{ left: `${pos(0)}%` }} />
              ) : null}
            </span>
            <span className="whitespace-nowrap text-right text-[13.5px] tabular-nums">
              <span className={cn(result ? "font-semibold" : "text-foreground", result && step.value < 0 && "text-negative")}>
                {step.kind === "cost" ? signedMoney(-step.value) : signedMoney(step.value)}
              </span>
              {step.kind !== "total" ? <span className="ml-1.5 text-[12px] text-ink-3">{share(step.value)}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** "68 420 zł" with a small "zł", like every other big figure in the panel. */
function MoneyFigure({ text }: { text: string }) {
  const m = /^(.*?)\s?(zł)$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      {m[1]}
      <small className="ml-[3px] text-[0.48em] tracking-[-0.02em]">{m[2]}</small>
    </>
  );
}

function ProfitCard({ data, view, lyWord }: { data: NetProfitData; view: NetProfitView; lyWord: string }) {
  const t = view.total;
  const hasRules = (data.config.file?.rules ?? 0) > 0;
  return (
    <div className="glass rounded-tile p-5 animate-rise sm:p-6">
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <div className="min-w-0">
          <h3 className="kick">Zysk netto · bez dzisiaj</h3>
          <p
            className={cn(
              "mt-3 text-[2.5rem] font-light leading-none tracking-[-0.035em] tabular-nums sm:text-[2.875rem]",
              t.net < 0 ? "text-negative" : "text-foreground"
            )}
          >
            <MoneyFigure text={signedMoney(t.net)} />
          </p>
          {t.days > 0 ? (
            <p className="mt-3 text-[13.5px] text-ink-2 tabular-nums">
              {view.netShare !== null ? (
                <>
                  <span className="font-medium text-foreground">
                    {view.netShare < 0 ? "−" : ""}
                    {pctPl(Math.abs(view.netShare * 100))}
                  </span>{" "}
                  przychodu
                </>
              ) : null}
              {view.blendedMarginPct !== null ? <> · średnia marża {pctPl(view.blendedMarginPct)}</> : null}
              {` · ${t.days} ${t.days === 1 ? "dzień" : "dni"} ze sprzedażą`}
            </p>
          ) : (
            <p className="mt-3 text-[13.5px] text-ink-2">W tym okresie nie ma jeszcze zakończonych dni ze sprzedażą.</p>
          )}
          {t.days > 0 ? <YearAgoLine data={data.yearAgo} lyWord={lyWord} /> : null}
          <p className="mt-4 text-pretty text-[13.5px] leading-relaxed text-foreground">{formulaText(view.settings)}</p>
          <p className="mt-1.5 text-pretty text-[13px] leading-relaxed text-ink-2">
            {coverageText(data.products, view.settings.marginPct, hasRules)}
          </p>
          <details className="group mt-1">
            <summary className="-ml-2 inline-flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-full px-2 text-[13px] font-medium text-ink-2 transition-colors duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
              <span className="group-open:hidden">Jak to liczymy</span>
              <span className="hidden group-open:inline">Zwiń</span>
              <ChevronDown aria-hidden className="h-3.5 w-3.5 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <ul className="mt-1.5 space-y-2 rounded-[18px] bg-chip px-4 py-3.5 text-[13px] leading-relaxed text-ink-2 sm:px-5">
              {methodNotes(view.settings).map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </details>
        </div>
        <div className="min-w-0 border-t border-line pt-5 lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0">
          <h3 className="kick mb-4">Na co poszedł przychód</h3>
          {t.revenue > 0 ? (
            <Waterfall view={view} />
          ) : (
            <p className="text-[13.5px] text-ink-2">Brak przychodu w zakończonych dniach tego okresu.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The "Zysk netto" section: the card when the default margin is set, an
 * invitation to set it otherwise, and the settings panel (open while
 * nothing is set). `saveSettings` absent = read-only (the demo).
 */
export function NetProfitSection({
  data,
  clientSlug,
  isAgency,
  saveSettings,
  saveMargins,
  readOnlyNote,
  lyWord = "rok temu",
}: {
  data: NetProfitData;
  clientSlug: string;
  isAgency: boolean;
  saveSettings?: SettingsSaver;
  saveMargins?: MarginsSaver;
  readOnlyNote?: string;
  /** "rok temu", or "poprzedni sezon" on a seasonal shop's season range. */
  lyWord?: string;
}) {
  const { view, config } = data;
  const productTable = view ? (data.productTable ?? null) : null;
  const campaigns = view ? (data.campaigns ?? null) : null;
  return (
    <section className="space-y-4" id="zysk-netto" aria-labelledby="zysk-netto-heading">
      <SectionHeader
        title={<span id="zysk-netto-heading">Zysk netto</span>}
        description="Ile naprawdę zostaje ze sprzedaży po VAT, koszcie towaru, zwrotach, prowizjach i wszystkich reklamach."
      />
      {data.failed ? (
        <p className="rounded-[18px] bg-chip px-4 py-3 text-sm leading-relaxed text-ink-2">
          Nie udało się wczytać ustawień zysku netto - odśwież stronę za chwilę.
        </p>
      ) : !config.marginAvailable ? (
        <p className="rounded-[18px] bg-chip px-4 py-3 text-sm leading-relaxed text-ink-2">
          {isAgency
            ? "Zysk netto potrzebuje ustawień e-commerce - uruchom migrację 0021_ecom_settings.sql w Supabase (SQL Editor)."
            : "Zysk netto nie jest jeszcze włączony - agencja musi go uruchomić."}
        </p>
      ) : (
        <>
          {view ? <ProfitCard data={data} view={view} lyWord={lyWord} /> : null}
          {view && (productTable || campaigns) ? (
            <div className="space-y-4">
              {productTable ? <ProductProfitCard table={productTable} view={view} /> : null}
              {campaigns ? <CampaignProfitSlot source={campaigns} view={view} /> : null}
            </div>
          ) : null}
          <NetProfitSettingsPanel
            clientSlug={clientSlug}
            settings={config.settings}
            file={config.file}
            products={data.products}
            configured={view !== null}
            saveSettings={saveSettings}
            saveMargins={saveMargins}
            readOnlyNote={readOnlyNote}
          />
        </>
      )}
    </section>
  );
}

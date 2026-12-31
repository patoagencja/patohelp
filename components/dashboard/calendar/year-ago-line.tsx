import { History } from "lucide-react";

import { dayLabel } from "@/lib/calendar/events";
import { signedPct, type YearAgo } from "@/lib/calendar/year-ago";

const WHAT: Record<YearAgo["kind"], string> = {
  sales: "Sprzedaż",
  sessions: "Ruch na stronie",
  clicks: "Kliknięcia w reklamy",
};

/**
 * "Rok temu": last year's edition as a few short facts. Facts only,
 * each figure set against a usual day before the occasion, so a client
 * reads "what this occasion does for us" without a chart.
 */
export function YearAgoLine({ data }: { data: YearAgo }) {
  const facts: Array<[string, string]> = [];
  if (data.liftPct !== null) facts.push([WHAT[data.kind], signedPct(data.liftPct)]);
  if (data.bestDay) facts.push(["Najlepszy dzień", dayLabel(data.bestDay.date)]);
  if (data.spendPct !== null) facts.push(["Wydatki", signedPct(data.spendPct)]);
  if (data.cpcPct !== null) facts.push(["Koszt kliknięcia", signedPct(data.cpcPct)]);
  if (facts.length === 0) return null;
  const compared = data.liftPct !== null || data.spendPct !== null || data.cpcPct !== null;

  return (
    <div className="mt-4 border-t border-[var(--line)] pt-4">
      <p className="flex items-center gap-2 text-sm font-medium">
        <History className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
        Rok temu ({data.year})
      </p>
      <dl className="mt-2 flex flex-wrap gap-1.5">
        {facts.map(([label, value]) => (
          <div key={label} className="inline-flex items-baseline gap-1.5 rounded-full bg-chip px-3 py-1 text-[13px]">
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-medium tabular-nums text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {compared ? (
        <p className="mt-2 text-[12px] text-muted-foreground">Na tle zwykłego dnia przed okazją.</p>
      ) : null}
    </div>
  );
}

import { formatInTimeZone } from "date-fns-tz";

import {
  alertItems,
  bestItems,
  briefLink,
  briefNote,
  calendarActions,
  diagnosisRepeatsBrief,
  goalActions,
  testActions,
  todayActions,
} from "@/components/dashboard/today/today-items";
import {
  TodayActions,
  TodayAlerts,
  TodayBest,
  TodayBrief,
  TodayColumn,
} from "@/components/dashboard/today/today-view";
import type { AbAd } from "@/lib/ab/types";
import { customEventDefs } from "@/lib/calendar/custom";
import { EVENTS, upcoming } from "@/lib/calendar/events";
import { activeReminders } from "@/lib/calendar/reminders";
import { getDemoAbSeries, getDemoAbView } from "@/lib/demo/ab";
import { getDemoAlerts } from "@/lib/demo/alerts";
import { getDemoDropDiagnosis } from "@/lib/demo/assistant";
import { DEMO_BRAND } from "@/lib/demo/brand";
import { demoOwnEvents } from "@/lib/demo/calendar";
import { demoGoalTiles } from "@/lib/demo/campaign-goals";
import { getDemoEcom } from "@/lib/demo/ecom";
import { getDemoSource } from "@/lib/demo/profile/store";
import type { DemoSource } from "@/lib/demo/source";
import { addDays, buildBrief, pickBriefSource, topBy } from "@/lib/today/brief";
import type { YesterdayBest } from "@/lib/today/load";

export const dynamic = "force-dynamic";

const BASE = "/demo-full";
const WARSAW_TZ = "Europe/Warsaw";

/**
 * Demo of "Dziś" for the demo shop: the same sections and words as
 * app/(dashboard)/[clientSlug]/dzis, fed by the data the other demo pages
 * show - the Sprzedaż demo's days for the brief and the top product, the
 * demo alerts and "Dlaczego spadło?", the Testy kreacji demo's proposals
 * and best ad, the demo goal tiles, the calendar's reminders for the demo
 * day. The shop has no season (like the demo nav), so no season budget row.
 */
export default async function DemoTodayPage() {
  const now = new Date();
  const src = await getDemoSource();
  const today = src.today;
  const hour = Number(formatInTimeZone(now, WARSAW_TZ, "H"));
  const yesterday = addDays(today, -1);

  const ecom = getDemoEcom(src, "30d", null);
  const picked = pickBriefSource({ isShop: true, trend: ecom.trend, shopDays: null, start: ecom.rangeStart, end: today });
  const brief = buildBrief({ picked, today, hour });
  const note = briefNote(picked?.kind ?? null, picked?.source ?? null, false);

  const diagnosis = getDemoDropDiagnosis(src);
  // The demo has no health notice (its sources never break).
  const attention = alertItems(getDemoAlerts(src), diagnosis);

  const ab = getDemoAbView(src, "7d");
  // The demo Kalendarz's occasions, its own events included.
  const occasions = [...EVENTS, ...customEventDefs(demoOwnEvents(today))];
  const reminders = activeReminders(upcoming(today, [], 60, occasions), today, { shop: true, branches: [] });
  const actions = todayActions({
    goal: goalActions(demoGoalTiles(src), BASE),
    test: testActions(ab, BASE),
    calendar: calendarActions(reminders, BASE),
  });

  return (
    <TodayColumn>
      <h1 className="sr-only">Dziś - {DEMO_BRAND}</h1>
      <TodayBrief brief={brief} note={note ? `${note} Dane przykładowe.` : null} link={briefLink(picked?.kind ?? null, BASE)} />
      <TodayAlerts
        rows={attention.rows}
        hidden={attention.hidden}
        total={attention.total}
        alertsHref={`${BASE}/alerty`}
        diagnosis={diagnosis}
        restateDrop={!diagnosis || !diagnosisRepeatsBrief(picked?.kind ?? null, diagnosis)}
        seenAbove={attention.seenAbove}
      />
      <TodayActions items={actions} calmHref={BASE} withTests />
      <TodayBest items={bestItems(demoBest(src, ab.tests.flatMap((t) => t.ads), yesterday), BASE, true)} />
    </TodayColumn>
  );
}

/** Yesterday's best product and ad, picked from the demo days like the live reads pick from theirs. */
function demoBest(src: DemoSource, ads: AbAd[], yesterday: string): YesterdayBest {
  const product = getDemoEcom(src, "30d", { start: yesterday, end: yesterday }).products[0] ?? null;
  const series = getDemoAbSeries(src, { adIds: ads.map((a) => a.adId), start: yesterday, end: yesterday });
  const top = topBy(series, (s) => s.days[0]?.value ?? 0);
  const ad = top ? ads.find((a) => a.adId === top.adId) : undefined;
  const day = top?.days[0];
  return {
    date: yesterday,
    product: product
      ? {
          name: product.itemName,
          revenue: product.revenueMinorUnits,
          count: product.quantity,
          unit: "items",
          source: "ga4",
        }
      : null,
    ad:
      ad && day
        ? {
            adId: ad.adId,
            name: ad.adName,
            campaignName: ad.campaignName,
            value: day.value,
            purchases: day.purchases,
            clicks: day.clicks,
            thumbnailUrl: ad.thumbnailUrl,
            video: (ad.totals.video3s ?? 0) > 0,
          }
        : null,
    campaign: null,
  };
}

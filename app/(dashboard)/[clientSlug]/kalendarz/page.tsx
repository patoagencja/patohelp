import { redirect } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";

import { CalendarView, DETAIL_DAYS } from "@/components/dashboard/calendar/calendar-view";
import { customByOccurrenceId, customEventDefs } from "@/lib/calendar/custom";
import { loadCustomEvents } from "@/lib/calendar/custom-load";
import { EVENTS, countdown, parseBranches, upcoming } from "@/lib/calendar/events";
import type { YearAgo } from "@/lib/calendar/year-ago";
import { loadYearAgo } from "@/lib/calendar/year-ago-load";
import { getClientBySlug, getViewer } from "@/lib/dashboard/context";

export const dynamic = "force-dynamic";

/**
 * Marketing calendar: a fixed list of Polish occasions with lead-time
 * phases, computed in code, plus the client's own events the agency adds
 * (premieres, sales, trade fairs - calendar_custom_events, migration 0051),
 * so the page paints at once for every client. Without that table the page
 * shows the built-in occasions only. "Rok temu" (last year's edition from
 * stored daily totals) streams into the cards after it - each card's line
 * on its own, so the calendar is rendered (and sent) once, not once as a
 * placeholder and again with the lines. The branch filter
 * lives in the URL (?branze=moda,dzieci) until clients get saved branches;
 * a client's own events show whatever is picked.
 */
export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: { clientSlug: string };
  searchParams: { branze?: string | string[]; plan?: string | string[] };
}) {
  // The client's own events need only the client row: they are read while
  // the viewer's role (two round trips) is still on its way.
  const viewerPromise = getViewer();
  // Awaited below; this only stops Node flagging an early rejection.
  viewerPromise.catch(() => {});
  const client = await getClientBySlug(params.clientSlug);
  if (!client) redirect("/login");

  // Calendar dates are Warsaw dates, whatever the server's timezone.
  const today = formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd");
  const picked = parseBranches(searchParams.branze);
  const [custom, viewer] = await Promise.all([loadCustomEvents(client.id, today), viewerPromise]);
  const own = custom.state === "ok" ? custom.events : [];
  const events = upcoming(today, picked, 365, [...EVENTS, ...customEventDefs(own)]);
  const isShop = client.clientType === "ecommerce";
  const byId = customByOccurrenceId(own);
  // Only the cards show last year's numbers; the far-off one-liners and the
  // client's own (one-off) events don't.
  const detailed = events.filter((occ) => {
    if (byId[occ.id]) return false;
    const cd = countdown(occ, today);
    return cd.state !== "wkrotce" || cd.daysToEvent <= DETAIL_DAYS;
  });
  // Nice to have: a failed read leaves the calendar as it is.
  const yearAgo = loadYearAgo(client.id, isShop, today, detailed).catch((): Record<string, YearAgo> => ({}));

  return (
    <div className="px-4 pb-6 pt-6 sm:px-6 md:pt-8">
      <CalendarView
        base={`/${params.clientSlug}`}
        today={today}
        events={events}
        picked={picked}
        showDelivery={isShop}
        yearAgo={yearAgo}
        custom={{
          byId,
          manage: viewer.isAgency ? { clientSlug: params.clientSlug, state: custom.state } : null,
        }}
        // A Dziś reminder or the Monday e-mail opens one occasion's plan.
        openPlan={typeof searchParams.plan === "string" ? searchParams.plan : null}
      />
    </div>
  );
}

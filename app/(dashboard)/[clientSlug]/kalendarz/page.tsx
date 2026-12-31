import { Suspense } from "react";
import { redirect } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";

import { CalendarView, DETAIL_DAYS } from "@/components/dashboard/calendar/calendar-view";
import { customByOccurrenceId, customEventDefs } from "@/lib/calendar/custom";
import { loadCustomEvents } from "@/lib/calendar/custom-load";
import { EVENTS, countdown, parseBranches, upcoming, type Occurrence } from "@/lib/calendar/events";
import { loadYearAgo } from "@/lib/calendar/year-ago-load";
import { getClientBySlug, getViewer } from "@/lib/dashboard/context";

export const dynamic = "force-dynamic";

type ViewProps = Omit<React.ComponentProps<typeof CalendarView>, "yearAgo">;

/**
 * Marketing calendar: a fixed list of Polish occasions with lead-time
 * phases, computed in code, plus the client's own events the agency adds
 * (premieres, sales, trade fairs - calendar_custom_events, migration 0051),
 * so the page paints at once for every client. Without that table the page
 * shows the built-in occasions only. "Rok temu" (last year's edition from
 * stored daily totals) streams into the cards after it. The branch filter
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
  const [client, viewer] = await Promise.all([getClientBySlug(params.clientSlug), getViewer()]);
  if (!client) redirect("/login");

  // Calendar dates are Warsaw dates, whatever the server's timezone.
  const today = formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd");
  const picked = parseBranches(searchParams.branze);
  const custom = await loadCustomEvents(client.id, today);
  const own = custom.state === "ok" ? custom.events : [];
  const events = upcoming(today, picked, 365, [...EVENTS, ...customEventDefs(own)]);
  const isShop = client.clientType === "ecommerce";
  const byId = customByOccurrenceId(own);
  const props: ViewProps = {
    base: `/${params.clientSlug}`,
    today,
    events,
    picked,
    showDelivery: isShop,
    custom: {
      byId,
      manage: viewer.isAgency ? { clientSlug: params.clientSlug, state: custom.state } : null,
    },
    // A Dziś reminder or the Monday e-mail opens one occasion's plan.
    openPlan: typeof searchParams.plan === "string" ? searchParams.plan : null,
  };
  // Only the cards show last year's numbers; the far-off one-liners and the
  // client's own (one-off) events don't.
  const detailed = events.filter((occ) => {
    if (byId[occ.id]) return false;
    const cd = countdown(occ, today);
    return cd.state !== "wkrotce" || cd.daysToEvent <= DETAIL_DAYS;
  });

  return (
    <div className="px-4 pb-6 pt-6 sm:px-6 md:pt-8">
      <Suspense fallback={<CalendarView {...props} />}>
        <WithYearAgo props={props} clientId={client.id} isShop={isShop} detailed={detailed} />
      </Suspense>
    </div>
  );
}

async function WithYearAgo({
  props,
  clientId,
  isShop,
  detailed,
}: {
  props: ViewProps;
  clientId: string;
  isShop: boolean;
  detailed: Occurrence[];
}) {
  // Nice to have: a failed read leaves the calendar as it is.
  const yearAgo = await loadYearAgo(clientId, isShop, props.today, detailed).catch(() => ({}));
  return <CalendarView {...props} yearAgo={yearAgo} />;
}

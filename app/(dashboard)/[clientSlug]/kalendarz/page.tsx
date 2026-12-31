import { Suspense } from "react";
import { redirect } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";

import { CalendarView, DETAIL_DAYS } from "@/components/dashboard/calendar/calendar-view";
import { countdown, parseBranches, upcoming, type Occurrence } from "@/lib/calendar/events";
import { loadYearAgo } from "@/lib/calendar/year-ago-load";
import { getClientBySlug } from "@/lib/dashboard/context";

export const dynamic = "force-dynamic";

type ViewProps = Omit<React.ComponentProps<typeof CalendarView>, "yearAgo">;

/**
 * Marketing calendar: a fixed list of Polish occasions with lead-time
 * phases, computed in code, so the page paints at once for every client.
 * "Rok temu" (last year's edition from stored daily totals) streams into
 * the cards after it. The branch filter lives in the URL
 * (?branze=moda,dzieci) until clients get saved branches.
 */
export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: { clientSlug: string };
  searchParams: { branze?: string | string[] };
}) {
  const client = await getClientBySlug(params.clientSlug);
  if (!client) redirect("/login");

  // Calendar dates are Warsaw dates, whatever the server's timezone.
  const today = formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd");
  const picked = parseBranches(searchParams.branze);
  const events = upcoming(today, picked);
  const isShop = client.clientType === "ecommerce";
  const props: ViewProps = {
    base: `/${params.clientSlug}`,
    today,
    events,
    picked,
    showDelivery: isShop,
  };
  // Only the cards show last year's numbers; the far-off one-liners don't.
  const detailed = events.filter((occ) => {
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

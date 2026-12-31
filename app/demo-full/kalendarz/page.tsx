import { formatInTimeZone } from "date-fns-tz";

import { CalendarView } from "@/components/dashboard/calendar/calendar-view";
import { customByOccurrenceId, customEventDefs } from "@/lib/calendar/custom";
import { EVENTS, parseBranches, upcoming } from "@/lib/calendar/events";
import { demoOwnEvents } from "@/lib/demo/calendar";

// Like every demo page: the demo layout reads search params (language), so
// static prerendering fails without this.
export const dynamic = "force-dynamic";

export default function DemoCalendarPage({
  searchParams,
}: {
  searchParams: { branze?: string | string[]; plan?: string | string[] };
}) {
  const today = formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd");
  const picked = parseBranches(searchParams.branze);
  const own = demoOwnEvents(today);
  return (
    <CalendarView
      base="/demo-full"
      today={today}
      events={upcoming(today, picked, 365, [...EVENTS, ...customEventDefs(own)])}
      picked={picked}
      showDelivery
      custom={{ byId: customByOccurrenceId(own), manage: null }}
      openPlan={typeof searchParams.plan === "string" ? searchParams.plan : null}
    />
  );
}

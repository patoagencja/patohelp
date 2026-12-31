import { formatInTimeZone } from "date-fns-tz";

import { CalendarView } from "@/components/dashboard/calendar/calendar-view";
import { parseBranches, upcoming } from "@/lib/calendar/events";

// Like every demo page: the demo layout reads search params (language), so
// static prerendering fails without this.
export const dynamic = "force-dynamic";

export default function DemoCalendarPage({ searchParams }: { searchParams: { branze?: string | string[] } }) {
  const today = formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd");
  const picked = parseBranches(searchParams.branze);
  return <CalendarView base="/demo-full" today={today} events={upcoming(today, picked)} picked={picked} showDelivery />;
}

import { formatInTimeZone } from "date-fns-tz";

import { CalendarView } from "@/components/dashboard/calendar/calendar-view";
import { customByOccurrenceId, customEventDefs, type CustomEvent } from "@/lib/calendar/custom";
import { EVENTS, addDays, parseBranches, upcoming } from "@/lib/calendar/events";

// Like every demo page: the demo layout reads search params (language), so
// static prerendering fails without this.
export const dynamic = "force-dynamic";

/**
 * The shop's own events, as the agency would add them (fictional), placed
 * relative to today so the demo always shows them ahead with live phases.
 */
function demoOwnEvents(today: string): CustomEvent[] {
  return [
    {
      id: "demo-dzien-otwarty",
      name: "Dzień otwarty w showroomie",
      start: addDays(today, 12),
      end: addDays(today, 12),
      size: "male",
      note: "Pokazy produktów i rabat dla odwiedzających - zaproszenia do osób z listy remarketingowej.",
      url: null,
    },
    {
      id: "demo-urodziny-sklepu",
      name: "Urodziny sklepu - tydzień rabatów",
      start: addDays(today, 38),
      end: addDays(today, 44),
      size: "duze",
      note: "Główna akcja sprzedażowa przed wiosną: 7 dni rabatów na całą ofertę.",
      url: "https://example.com/urodziny",
    },
  ];
}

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

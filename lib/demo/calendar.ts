import type { CustomEvent } from "@/lib/calendar/custom";
import { addDays } from "@/lib/calendar/events";

/**
 * The demo shop's own events, as the agency would add them (fictional),
 * placed relative to today so the demo always shows them ahead with live
 * phases. Shared by the demo Kalendarz and the demo Dziś (its reminders
 * open these plans), so both pages show the same events.
 */
export function demoOwnEvents(today: string): CustomEvent[] {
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

import { redirect } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";

import { CalendarView } from "@/components/dashboard/calendar/calendar-view";
import { parseBranches, upcoming } from "@/lib/calendar/events";
import { getClientBySlug } from "@/lib/dashboard/context";

export const dynamic = "force-dynamic";

/**
 * Marketing calendar: a fixed list of Polish occasions with lead-time
 * phases, computed in code - no database reads beyond the client itself,
 * so it works for every client before any sync. The branch filter lives in
 * the URL (?branze=moda,dzieci) until clients get saved branches.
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

  return (
    <div className="px-4 pb-6 pt-6 sm:px-6 md:pt-8">
      <CalendarView
        base={`/${params.clientSlug}`}
        today={today}
        events={upcoming(today, picked)}
        picked={picked}
        showDelivery={client.clientType === "ecommerce"}
      />
    </div>
  );
}

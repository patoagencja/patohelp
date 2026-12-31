import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { NextResponse } from "next/server";

import { isCronAuthorized } from "@/lib/integrations/cron-auth";
import { aiErrorKind, countErrorKinds, type AiErrorKind } from "@/lib/ai/error-kind";
import { generateWeeklySummary } from "@/lib/ai/summary";
import { describeError } from "@/lib/integrations/errors";
import { createAdminClient } from "@/lib/supabase/admin";

// Vercel Cron (daily, 7:00 Warsaw): generate the Polish AI summary for every
// client that has ad data. Idempotent per day - skips clients already
// summarized today.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A client whose newest ads / GA4 day is older than this gets no summary. */
const FRESH_DAYS = 3;

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // The scheduler pings every 30 min. The first ping of the day used to
  // write the day's only summary at 00:00-00:30 from yesterday's half-synced
  // numbers; wait for the night's syncs (lib/ai/summary.ts assumes 6-7 am).
  const hourPl = Number(formatInTimeZone(new Date(), "Europe/Warsaw", "H"));
  if (hourPl < 6 && !new URL(request.url).searchParams.has("force")) {
    return NextResponse.json({ ok: true, skipped: "before 6:00 Warsaw" });
  }

  const admin = createAdminClient();
  // Warsaw midnight as a UTC instant. A hard-coded "+02:00" is only right in
  // summer: in winter (CET, +01:00) it put "today" an hour early.
  const todayStart = fromZonedTime(
    `${formatInTimeZone(new Date(), "Europe/Warsaw", "yyyy-MM-dd")}T00:00:00`,
    "Europe/Warsaw"
  ).toISOString();

  const { data: clients } = await admin.from("clients").select("id, slug");

  // Warsaw calendar day FRESH_DAYS ago (ads_daily / ga4_daily dates are local).
  const freshSince = formatInTimeZone(
    new Date(Date.now() - FRESH_DAYS * 24 * 60 * 60 * 1000),
    "Europe/Warsaw",
    "yyyy-MM-dd"
  );

  let generated = 0;
  let skipped = 0;
  let stale = 0;
  const errors: string[] = [];
  // One word per failure (billing, auth, model...): the scheduler's public log
  // prints only numbers, and "errors: 4" alone never said why.
  const kinds: AiErrorKind[] = [];

  for (const client of clients ?? []) {
    try {
      // Skip clients with no ad data at all (one row is enough to know; an
      // exact count walked a large account's whole table every half hour).
      const { data: anyAd } = await admin
        .from("ads_daily")
        .select("id")
        .eq("client_id", client.id)
        .limit(1);
      if (!anyAd?.length) {
        skipped += 1;
        continue;
      }

      // Idempotence: one summary per day.
      const { count: todayCount } = await admin
        .from("ai_summaries")
        .select("id", { count: "exact", head: true })
        .eq("client_id", client.id)
        .gte("generated_at", todayStart);
      if (todayCount) {
        skipped += 1;
        continue;
      }

      // No summary while a client's data has stopped coming in (an expired
      // connection): "a week with no rows" reads as "nothing happened" when
      // we just can't see it, and it costs a model call for nothing. Ads or
      // GA4 rows within the last FRESH_DAYS days count as live.
      const [{ data: freshAd }, { data: freshGa4 }] = await Promise.all([
        admin.from("ads_daily").select("date").eq("client_id", client.id).gte("date", freshSince).limit(1),
        admin.from("ga4_daily").select("date").eq("client_id", client.id).gte("date", freshSince).limit(1),
      ]);
      if (!freshAd?.length && !freshGa4?.length) {
        stale += 1;
        continue;
      }

      await generateWeeklySummary(admin, client.id);
      generated += 1;
    } catch (err) {
      const message = describeError(err);
      console.error(`[cron/generate-summary] ${client.slug} failed`, message);
      errors.push(`${client.slug}: ${message}`);
      kinds.push(aiErrorKind(err));
    }
  }

  return NextResponse.json({ ok: true, generated, skipped, stale, ...countErrorKinds(kinds), errors });
}

import { formatInTimeZone } from "date-fns-tz";

/** "31.12, 14:05" (this year) or "31.12.2025, 14:05", in Warsaw time. */
export function askedAt(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = formatInTimeZone(d, "Europe/Warsaw", "yyyy") === formatInTimeZone(now, "Europe/Warsaw", "yyyy");
  return formatInTimeZone(d, "Europe/Warsaw", sameYear ? "d.MM, HH:mm" : "d.MM.yyyy, HH:mm");
}

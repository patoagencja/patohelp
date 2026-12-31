// Which way the dashboard reads a period's ads. Import-free so it can be
// unit tested.

/**
 * Periods at least this long read per-campaign totals from Postgres
 * (migration 0043) instead of one row per campaign per day. Was 45 days;
 * 28 brings in the default "Ostatnie 30 dni" and "Ten miesiąc" / "Poprzedni
 * miesiąc" - on a large account those were the slowest views people open
 * every day. Both paths give the same numbers; weeks stay on rows, where the
 * row read is already small.
 */
export const TOTALS_PATH_MIN_DAYS = 28;

/** Read the period through the 0043 function? `usable`: it exists and the totals view works. */
export function readsTotals(days: number, usable: boolean): boolean {
  return usable && days >= TOTALS_PATH_MIN_DAYS;
}

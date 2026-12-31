// Order of the clients a cron run goes through when it may not reach them
// all (a time budget inside maxDuration). Import-free so it can be unit
// tested under Node's type stripping.

/** Length of one tick of the notify-alerts cron (every 30 minutes). */
export const ALERT_TICK_MS = 30 * 60_000;

/**
 * `list` started at a different client each tick (a rotation by the tick
 * number), so when a run's budget cuts the tail off, the clients left out
 * are not the same ones on every run. Every client still comes exactly
 * once, in the same relative order.
 */
export function rotateForTick<T>(list: readonly T[], nowMs: number, tickMs: number = ALERT_TICK_MS): T[] {
  if (list.length < 2) return [...list];
  const tick = Math.floor(nowMs / tickMs);
  const offset = ((tick % list.length) + list.length) % list.length;
  return [...list.slice(offset), ...list.slice(0, offset)];
}

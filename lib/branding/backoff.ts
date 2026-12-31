// A short "don't ask again yet" memory for image hosts that just failed in a
// way worth retrying (timeout, 5xx, 429). The logo look and the watermark
// never cache such a miss - but without this, a client's site that hangs
// made every page view start another 8 s fetch, and the layout wait out its
// whole 2.5 s budget for it, until the site came back. Per process: a fresh
// instance tries once, then holds off. Import-free (unit-tested directly).

export interface Backoff {
  /** True while `key` failed less than the backoff ago. */
  blocked(key: string): boolean;
  /** `key` just failed: hold off from now. */
  note(key: string): void;
  /** An explicit retry (the agency saving or previewing): try now. */
  clear(key: string): void;
}

/** At most this many keys remembered; the oldest go first. */
const MAX_KEYS = 500;

export function createBackoff(ms: number, now: () => number = Date.now): Backoff {
  const until = new Map<string, number>();
  return {
    blocked(key) {
      const t = until.get(key);
      if (t === undefined) return false;
      if (now() < t) return true;
      until.delete(key);
      return false;
    },
    note(key) {
      until.delete(key);
      until.set(key, now() + ms);
      while (until.size > MAX_KEYS) {
        const oldest = until.keys().next().value;
        if (oldest === undefined) break;
        until.delete(oldest);
      }
    },
    clear(key) {
      until.delete(key);
    },
  };
}

export type Throttle = {
  /** True, and counted, when `key` has had fewer than `max` passes in the last `windowMs`. */
  take(key: string, now: number): boolean;
};

/** A sliding-window count per key, in memory. Refused calls don't count. */
export function createThrottle(max: number, windowMs: number): Throttle {
  const passes = new Map<string, number[]>();
  return {
    take(key, now) {
      const recent = (passes.get(key) ?? []).filter((t) => now - t < windowMs);
      const ok = recent.length < max;
      if (ok) recent.push(now);
      if (recent.length > 0) passes.set(key, recent);
      else passes.delete(key);
      return ok;
    },
  };
}

// On globalThis so there is one per server process, however many of Next's server bundles include this module.
const shared = globalThis as unknown as { pzReactionEmails?: Throttle };

/**
 * At most 10 reaction emails per reader per hour, reactions on posts and on comments together. Reacting itself is never
 * limited, only the emails. In memory, so a restart starts everyone afresh; that's fine for emails.
 */
export const reactionEmails: Throttle = (shared.pzReactionEmails ??= createThrottle(10, 3600_000));

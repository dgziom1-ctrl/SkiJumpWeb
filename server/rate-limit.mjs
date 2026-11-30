// SPDX-License-Identifier: GPL-3.0-or-later
// Token buckets in memory. Limits are generous: ten players may share one address.

export const LIMITS = {
  api: { burst: 150, perSecond: 60 },
  create: { burst: 6, perSecond: 0.1 },
  join: { burst: 30, perSecond: 0.5 },
};

export function createRateLimiter(limits = LIMITS, now = Date.now) {
  const buckets = new Map();
  return {
    allow(kind, who) {
      const { burst, perSecond } = limits[kind];
      const key = `${kind}|${who}`;
      const time = now();
      const old = buckets.get(key) ?? { tokens: burst, at: time };
      const tokens = Math.min(burst, old.tokens + ((time - old.at) / 1000) * perSecond);
      const allowed = tokens >= 1;
      buckets.set(key, { tokens: allowed ? tokens - 1 : tokens, at: time });
      return allowed;
    },
    /** Forgets addresses idle long enough for their buckets to be full again. */
    prune() {
      for (const [key, bucket] of buckets) if (now() - bucket.at > 120_000) buckets.delete(key);
    },
  };
}

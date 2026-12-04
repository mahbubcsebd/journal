const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export interface LimitDecision {
  allowed: boolean;
  reason?: string;
}

/** In-memory limiter: a per-client rolling minute window plus a global daily cap (cost guard). */
export function createChatLimiter(perMinute: number, perDay: number, now: () => number = Date.now) {
  const byClient = new Map<string, number[]>();
  let dayStart = now();
  let dayCount = 0;

  return function check(clientId: string): LimitDecision {
    const t = now();
    if (t - dayStart >= DAY_MS) {
      dayStart = t;
      dayCount = 0;
    }
    if (dayCount >= perDay) return { allowed: false, reason: 'Daily chat limit reached.' };

    const recent = (byClient.get(clientId) ?? []).filter((at) => t - at < MINUTE_MS);
    if (recent.length >= perMinute) {
      byClient.set(clientId, recent);
      return { allowed: false, reason: 'Too many messages. Wait a minute.' };
    }
    byClient.set(clientId, [...recent, t]);
    dayCount += 1;
    return { allowed: true };
  };
}

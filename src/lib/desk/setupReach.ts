import type { Setup } from "./types";

/**
 * How reachable a setup's entry is from the live price. An SMC zone far above
 * (buy) or below (sell) the market is not a live plan: by the time price travels
 * back, the higher-timeframe structure that drew the zone has usually changed.
 */

/** A waiting setup is "stale" once price sits more than this many × the trade's own risk from the entry. */
export const FAR_RISK_MULT = 1.5;

export interface Reach {
  /** price is inside the zone now (ready to react) */
  inside: boolean;
  /** price pushed through the zone the wrong way (idea failed) */
  gone: boolean;
  /** price is so far from the entry that the zone will likely change before it returns */
  far: boolean;
  /** absolute distance from price to the entry */
  distance: number;
  /** the trade's risk (entry → stop) */
  risk: number;
}

export function setupReach(s: Setup, price: number): Reach {
  const inside = price <= s.zoneTop && price >= s.zoneBottom;
  const gone = s.dir === "bull" ? price < s.zoneBottom : price > s.zoneTop;
  const risk = Math.abs(s.entry - s.stop);
  const distance = Math.abs(price - s.entry);
  const far = !gone && !inside && risk > 0 && distance > FAR_RISK_MULT * risk;
  return { inside, gone, far, distance, risk };
}

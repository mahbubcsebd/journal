import { atrSeries, detectPatterns, type CandlePattern } from "./candlePatterns";
import type { Candle, Setup } from "./types";

/**
 * Confirmation entry for an SMC setup, the "candle stop" rule tested in the server's
 * smcConfirmBacktest (keep the two in step): after price touches the zone, wait up
 * to CONFIRM_BARS closed candles for a confirmation candle in the setup's direction
 * that overlaps the zone. Enter at the next open with the stop beyond that candle.
 * Skip the setup if the SMC stop is hit first or no candle comes in time.
 */

export const CONFIRM_BARS = 6;
const ZONE_TOL_ATR = 0.25;
const STOP_BUFFER_ATR = 0.1;

export type ConfirmStatus = "touch" | "waiting" | "confirmed" | "missed" | "stopped" | "expired";

export interface ConfirmPlan {
  entry: number;
  stop: number;
  target: number;
  rr: number;
}

export interface ConfirmEntry {
  status: ConfirmStatus;
  /** closed candles left to wait for confirmation */
  barsLeft: number;
  trigger: CandlePattern | null;
  /** stop beyond the confirmation candle, once confirmed */
  stop: number | null;
  plan: ConfirmPlan | null;
}

const touches = (c: Candle, s: Setup) => (s.dir === "bull" ? c.low <= s.zoneTop : c.high >= s.zoneBottom);
const hitsStop = (c: Candle, s: Setup) => (s.dir === "bull" ? c.low <= s.stop : c.high >= s.stop);

/**
 * Status from closed candles only; call `withPrice` for the live plan.
 * @param closed closed candles, oldest first
 * @param since  only candles after this time count (the zone's creation)
 */
export function confirmEntry(setup: Setup, closed: readonly Candle[], since: number): ConfirmEntry {
  const none = { trigger: null, stop: null, plan: null };
  const last = closed.length - 1;
  const touchIndex = closed.findIndex((c) => c.time > since && touches(c, setup));
  if (touchIndex < 0 || last < 0) return { status: "touch", barsLeft: CONFIRM_BARS, ...none };

  const atr = atrSeries(closed);
  const patterns = detectPatterns(closed);
  for (let i = touchIndex; i <= last; i++) {
    if (hitsStop(closed[i], setup)) return { status: "stopped", barsLeft: 0, ...none };
    const tol = ZONE_TOL_ATR * atr[i];
    const trigger = patterns.find(
      (p) => p.index === i && p.dir === setup.dir && p.low <= setup.zoneTop + tol && p.high >= setup.zoneBottom - tol,
    );
    if (trigger) {
      if (i < last) return { status: "missed", barsLeft: 0, trigger, stop: null, plan: null };
      const buffer = STOP_BUFFER_ATR * atr[i];
      const stop = setup.dir === "bull" ? trigger.low - buffer : trigger.high + buffer;
      return { status: "confirmed", barsLeft: 0, trigger, stop, plan: null };
    }
    if (i - touchIndex >= CONFIRM_BARS) return { status: "expired", barsLeft: 0, ...none };
  }
  return { status: "waiting", barsLeft: CONFIRM_BARS - (last - touchIndex), ...none };
}

/** Live plan for a confirmed entry: market entry at `price`. Past the stop or target it is missed. */
export function withPrice(c: ConfirmEntry, setup: Setup, price: number): ConfirmEntry {
  if (c.status !== "confirmed" || c.stop === null) return c;
  const long = setup.dir === "bull";
  const risk = long ? price - c.stop : c.stop - price;
  const reward = long ? setup.target - price : price - setup.target;
  if (!(risk > 0) || !(reward > 0)) return { ...c, status: "missed", plan: null };
  return { ...c, plan: { entry: price, stop: c.stop, target: setup.target, rr: reward / risk } };
}

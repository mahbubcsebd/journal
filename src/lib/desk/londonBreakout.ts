import { TF_SECONDS, type Candle, type Dir, type TF } from "./types";

/**
 * Live London breakout of the Asian range, the same rules as the server benchmark
 * (smc-desk/server/src/breakout.ts): Asia range 00:00–06:00 UTC, the first candle
 * of London (07:00–10:00 London clock) that closes outside it is the signal, stop at
 * the middle of the range, target 2R, one trade a day, closed at 21:00 UTC.
 */

const HOUR = 3_600;
const DAY = 86_400;
const ASIA_END_HOUR = 6;
const LONDON_FROM = 7;
const LONDON_TO = 10;
const EXIT_HOUR_UTC = 21;
export const BREAKOUT_TARGET_R = 2;
/** Above H1 a London session has too few candles to break out on. */
const MAX_TF_SEC = HOUR;
/** fewer Asian candles than this is not a range worth trading */
const MIN_ASIA_CANDLES = 3;

export type BreakoutStatus = "forming" | "waiting" | "open" | "target" | "stop" | "closed" | "noBreak";

export interface BreakoutTrade {
  dir: Dir;
  entry: number;
  stop: number;
  target: number;
  rr: number;
  /** open time of the candle that closed outside the range */
  signalTime: number;
}

export interface LondonBreakout {
  high: number;
  low: number;
  mid: number;
  londonFrom: number;
  londonTo: number;
  status: BreakoutStatus;
  trade: BreakoutTrade | null;
  /** the signal is on the last closed candle: enter now, later is chasing */
  fresh: boolean;
}

const londonFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", hourCycle: "h23" });

/** Hours London is ahead of UTC at `t` (0 in winter, 1 in summer). */
export function londonOffsetHours(t: number): number {
  const local = Number(londonFormat.format(new Date(t * 1000)));
  const utc = new Date(t * 1000).getUTCHours();
  return (local - utc + 24) % 24;
}

function signalFor(k: Candle, high: number, low: number): BreakoutTrade | null {
  const long = k.close > high;
  if (!long && !(k.close < low)) return null;
  const stop = (high + low) / 2;
  const risk = Math.abs(k.close - stop);
  const target = long ? k.close + BREAKOUT_TARGET_R * risk : k.close - BREAKOUT_TARGET_R * risk;
  return { dir: long ? "bull" : "bear", entry: k.close, stop, target, rr: BREAKOUT_TARGET_R, signalTime: k.time };
}

/** Stop is checked before target inside one candle: the cautious reading. */
function outcome(trade: BreakoutTrade, after: readonly Candle[], exitAt: number, now: number): BreakoutStatus {
  const long = trade.dir === "bull";
  for (const k of after) {
    if (k.time >= exitAt) return "closed";
    if (long ? k.low <= trade.stop : k.high >= trade.stop) return "stop";
    if (long ? k.high >= trade.target : k.low <= trade.target) return "target";
  }
  return now >= exitAt ? "closed" : "open";
}

/**
 * Today's breakout read from closed candles. `now` is unix seconds.
 * Null when the timeframe is above H1 or today has no usable Asian range.
 */
export function londonBreakout(closed: readonly Candle[], tf: TF, now: number): LondonBreakout | null {
  const tfSec = TF_SECONDS[tf];
  if (tfSec > MAX_TF_SEC || now <= 0) return null;
  const day = Math.floor(now / DAY) * DAY;
  const today = closed.filter((k) => k.time >= day && k.time < day + DAY);
  const asia = today.filter((k) => k.time < day + ASIA_END_HOUR * HOUR);
  if (asia.length < MIN_ASIA_CANDLES) return null;
  const high = Math.max(...asia.map((k) => k.high));
  const low = Math.min(...asia.map((k) => k.low));
  if (!(high > low)) return null;

  const offset = londonOffsetHours(day + LONDON_FROM * HOUR);
  const londonFrom = day + (LONDON_FROM - offset) * HOUR;
  const londonTo = day + (LONDON_TO - offset) * HOUR;
  const base = { high, low, mid: (high + low) / 2, londonFrom, londonTo, trade: null, fresh: false };
  if (now < day + ASIA_END_HOUR * HOUR) return { ...base, status: "forming" };

  const index = today.findIndex((k) => k.time >= londonFrom && k.time < londonTo && signalFor(k, high, low) !== null);
  if (index < 0) return { ...base, status: now >= londonTo ? "noBreak" : "waiting" };

  const trade = signalFor(today[index], high, low);
  if (!trade) return { ...base, status: "waiting" };
  const status = outcome(trade, today.slice(index + 1), day + EXIT_HOUR_UTC * HOUR, now);
  const fresh = status === "open" && now < trade.signalTime + 2 * tfSec;
  return { ...base, status, trade, fresh };
}

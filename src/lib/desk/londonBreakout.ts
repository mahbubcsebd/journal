import { TF_SECONDS, type Candle, type Dir, type TF } from "./types";

/**
 * Live session breakouts, the same rules as the server benchmarks
 * (smc-desk/server/src/breakout.ts). One trade a day, stop at the middle of the
 * range, target 2R, closed at 21:00 UTC.
 * - London: Asia range 00:00–06:00 UTC, signal = first close outside it in London 07–10 (London clock).
 * - New York: London 07–10 range, signal = first close outside it in New York 07–10 (New York clock).
 */

const HOUR = 3_600;
const DAY = 86_400;
const EXIT_HOUR_UTC = 21;
export const BREAKOUT_TARGET_R = 2;
/** Above H1 a session has too few candles to break out on. */
const MAX_TF_SEC = HOUR;
/** fewer range candles than this is not a range worth trading */
const MIN_RANGE_CANDLES = 3;

export type BreakoutKind = "london" | "ny";
export type BreakoutStatus = "forming" | "waiting" | "open" | "target" | "stop" | "closed" | "noBreak";

type Zone = "UTC" | "Europe/London" | "America/New_York";
interface Window {
  zone: Zone;
  /** local clock hours [from, to) */
  from: number;
  to: number;
}

const RULES: Record<BreakoutKind, { range: Window; trade: Window }> = {
  london: { range: { zone: "UTC", from: 0, to: 6 }, trade: { zone: "Europe/London", from: 7, to: 10 } },
  ny: { range: { zone: "Europe/London", from: 7, to: 10 }, trade: { zone: "America/New_York", from: 7, to: 10 } },
};

export interface BreakoutTrade {
  dir: Dir;
  entry: number;
  stop: number;
  target: number;
  rr: number;
  /** open time of the candle that closed outside the range */
  signalTime: number;
}

export interface SessionBreakout {
  kind: BreakoutKind;
  high: number;
  low: number;
  mid: number;
  /** when the range is complete */
  rangeTo: number;
  /** signal window */
  tradeFrom: number;
  tradeTo: number;
  status: BreakoutStatus;
  trade: BreakoutTrade | null;
  /** the signal is on the last closed candle: enter now, later is chasing */
  fresh: boolean;
}

type LiveRead = Pick<SessionBreakout, "status" | "fresh">;

/** Something to act on: a fresh signal (enter now) or the window is open and waiting for the break. A missed running trade is not. */
export function isBreakoutLive(read: LiveRead): boolean {
  return (read.status === "open" && read.fresh) || read.status === "waiting";
}

const liveRank = (read: LiveRead) => (read.status === "open" && read.fresh ? 0 : read.status === "waiting" ? 1 : 2);

/** Actionable breakouts first (enter now before waiting), the rest keep their order. */
export function orderBreakouts<T extends LiveRead>(reads: readonly T[]): T[] {
  return reads
    .map((read, i) => ({ read, i, rank: liveRank(read) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.read);
}

const formats = new Map<Zone, Intl.DateTimeFormat>();

/** Hours `zone` is ahead of UTC at `t` (London 0/+1, New York −5/−4). */
export function zoneOffsetHours(zone: Zone, t: number): number {
  if (zone === "UTC") return 0;
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "numeric", hourCycle: "h23" });
    formats.set(zone, f);
  }
  const diff = (Number(f.format(new Date(t * 1000))) - new Date(t * 1000).getUTCHours() + 24) % 24;
  return diff > 12 ? diff - 24 : diff;
}

export const londonOffsetHours = (t: number) => zoneOffsetHours("Europe/London", t);

/** UTC start and end of a local-clock window on UTC day `day`. */
function windowOn(day: number, w: Window): [number, number] {
  const offset = zoneOffsetHours(w.zone, day + w.from * HOUR);
  return [day + (w.from - offset) * HOUR, day + (w.to - offset) * HOUR];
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
 * Null when the timeframe is above H1 or today's range has too few candles yet.
 */
export function sessionBreakout(kind: BreakoutKind, closed: readonly Candle[], tf: TF, now: number): SessionBreakout | null {
  const tfSec = TF_SECONDS[tf];
  if (tfSec > MAX_TF_SEC || now <= 0) return null;
  const rule = RULES[kind];
  const day = Math.floor(now / DAY) * DAY;
  const [rangeFrom, rangeTo] = windowOn(day, rule.range);
  const [tradeFrom, tradeTo] = windowOn(day, rule.trade);
  const today = closed.filter((k) => k.time >= day && k.time < day + DAY);
  const range = today.filter((k) => k.time >= rangeFrom && k.time < rangeTo);
  if (range.length < MIN_RANGE_CANDLES) return null;
  const high = Math.max(...range.map((k) => k.high));
  const low = Math.min(...range.map((k) => k.low));
  if (!(high > low)) return null;

  const base = { kind, high, low, mid: (high + low) / 2, rangeTo, tradeFrom, tradeTo, trade: null, fresh: false };
  if (now < rangeTo) return { ...base, status: "forming" };

  const index = today.findIndex((k) => k.time >= tradeFrom && k.time < tradeTo && signalFor(k, high, low) !== null);
  if (index < 0) return { ...base, status: now >= tradeTo ? "noBreak" : "waiting" };

  const trade = signalFor(today[index], high, low);
  if (!trade) return { ...base, status: "waiting" };
  const status = outcome(trade, today.slice(index + 1), day + EXIT_HOUR_UTC * HOUR, now);
  const fresh = status === "open" && now < trade.signalTime + 2 * tfSec;
  return { ...base, status, trade, fresh };
}

/** Today's range end and signal window, known before any candle arrives. Null above H1. */
export function breakoutSlot(kind: BreakoutKind, tf: TF, now: number): { kind: BreakoutKind; rangeTo: number; tradeFrom: number; tradeTo: number } | null {
  if (TF_SECONDS[tf] > MAX_TF_SEC || now <= 0) return null;
  const day = Math.floor(now / DAY) * DAY;
  const [, rangeTo] = windowOn(day, RULES[kind].range);
  const [tradeFrom, tradeTo] = windowOn(day, RULES[kind].trade);
  return { kind, rangeTo, tradeFrom, tradeTo };
}

export const londonBreakout =(closed: readonly Candle[], tf: TF, now: number) => sessionBreakout("london", closed, tf, now);
export const nyBreakout = (closed: readonly Candle[], tf: TF, now: number) => sessionBreakout("ny", closed, tf, now);

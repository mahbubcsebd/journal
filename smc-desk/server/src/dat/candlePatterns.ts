// Copy of journal src/lib/desk/candlePatterns.ts — keep the two files identical apart from import paths.
import type { Candle, Dir } from "../types.js";

/**
 * Candlestick pattern detection on closed candles.
 *
 * Sizes are measured against ATR so the same rules work on gold, FX and indices
 * and on every timeframe. Reversal patterns only count when they form at a local
 * swing extreme (a hammer in the middle of a range means nothing).
 */

export type PatternKind =
  | "bullEngulf"
  | "bearEngulf"
  | "morningStar"
  | "eveningStar"
  | "hammer"
  | "shootingStar"
  | "piercing"
  | "darkCloud"
  | "threeSoldiers"
  | "threeCrows"
  | "tweezerBottom"
  | "tweezerTop";

export interface CandlePattern {
  kind: PatternKind;
  dir: Dir;
  /** index of the candle that completes the pattern */
  index: number;
  /** open time of the first and last candle of the pattern */
  start: number;
  time: number;
  /** extremes of the pattern: a stop goes beyond them */
  low: number;
  high: number;
  /** 1 weak … 3 strong */
  strength: 1 | 2 | 3;
}

export const PATTERN_LABEL: Record<PatternKind, string> = {
  bullEngulf: "Engulf",
  bearEngulf: "Engulf",
  morningStar: "M.Star",
  eveningStar: "E.Star",
  hammer: "Hammer",
  shootingStar: "S.Star",
  piercing: "Pierce",
  darkCloud: "D.Cloud",
  threeSoldiers: "3 Soldiers",
  threeCrows: "3 Crows",
  tweezerBottom: "Tweezer",
  tweezerTop: "Tweezer",
};

const STRENGTH: Record<PatternKind, 1 | 2 | 3> = {
  bullEngulf: 3,
  bearEngulf: 3,
  morningStar: 3,
  eveningStar: 3,
  hammer: 2,
  shootingStar: 2,
  piercing: 2,
  darkCloud: 2,
  threeSoldiers: 2,
  threeCrows: 2,
  tweezerBottom: 1,
  tweezerTop: 1,
};

const ATR_LEN = 14;
/** Candles smaller than this share of ATR are noise. */
const MIN_RANGE_ATR = 0.3;
/** A real body must be at least this share of ATR. */
const MIN_BODY_ATR = 0.3;
/** Bars before a reversal pattern that it must out-reach to be at a swing extreme. */
const SWING_LOOKBACK = 5;
/** Slack for "equal" prices (opens vs closes, tweezer lows), as a share of ATR. */
const TOL_ATR = 0.1;

const body = (c: Candle) => Math.abs(c.close - c.open);
const range = (c: Candle) => c.high - c.low;
const upperWick = (c: Candle) => c.high - Math.max(c.open, c.close);
const lowerWick = (c: Candle) => Math.min(c.open, c.close) - c.low;
const isBull = (c: Candle) => c.close > c.open;
const isBear = (c: Candle) => c.close < c.open;
const mid = (c: Candle) => (c.open + c.close) / 2;
/** A solid candle: real body, not mostly wick. */
const isStrong = (c: Candle, atr: number) => body(c) >= MIN_BODY_ATR * atr && body(c) >= 0.5 * range(c);

/** Simple moving average of true range; entries before enough history use what exists. */
export function atrSeries(candles: readonly Candle[], len = ATR_LEN): number[] {
  const out: number[] = [];
  let sum = 0;
  const trs: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = i > 0 ? candles[i - 1].close : c.close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    trs.push(tr);
    sum += tr;
    if (trs.length > len) sum -= trs[trs.length - 1 - len];
    out.push(sum / Math.min(trs.length, len));
  }
  return out;
}

/** True when `low` is at or below every low of the bars just before `start`. */
function atSwingLow(candles: readonly Candle[], start: number, low: number, tol: number) {
  if (start < SWING_LOOKBACK) return false;
  for (let j = start - SWING_LOOKBACK; j < start; j++) if (candles[j].low < low - tol) return false;
  return true;
}

function atSwingHigh(candles: readonly Candle[], start: number, high: number, tol: number) {
  if (start < SWING_LOOKBACK) return false;
  for (let j = start - SWING_LOOKBACK; j < start; j++) if (candles[j].high > high + tol) return false;
  return true;
}

type Detector = (candles: readonly Candle[], i: number, atr: number) => PatternKind | null;

const pinBar: Detector = (cs, i, atr) => {
  const c = cs[i];
  const r = range(c);
  if (r < MIN_RANGE_ATR * atr || body(c) > r / 3) return null;
  const tol = TOL_ATR * atr;
  if (lowerWick(c) >= 2 * body(c) && lowerWick(c) >= 0.6 * r && upperWick(c) <= 0.25 * r && atSwingLow(cs, i, c.low, tol)) return "hammer";
  if (upperWick(c) >= 2 * body(c) && upperWick(c) >= 0.6 * r && lowerWick(c) <= 0.25 * r && atSwingHigh(cs, i, c.high, tol)) return "shootingStar";
  return null;
};

const twoBar: Detector = (cs, i, atr) => {
  if (i < 1) return null;
  const p = cs[i - 1];
  const c = cs[i];
  const tol = TOL_ATR * atr;
  const low = Math.min(p.low, c.low);
  const high = Math.max(p.high, c.high);

  if (isBear(p) && isBull(c) && atSwingLow(cs, i - 1, low, tol)) {
    if (c.open <= p.close + tol && c.close >= p.open && body(c) > body(p) && body(c) >= MIN_BODY_ATR * atr) return "bullEngulf";
    if (isStrong(p, atr) && c.open <= p.close + tol && c.close > p.close + body(p) / 2 && c.close < p.open) return "piercing";
    if (Math.abs(p.low - c.low) <= tol && range(p) >= MIN_RANGE_ATR * atr && range(c) >= MIN_RANGE_ATR * atr) return "tweezerBottom";
  }
  if (isBull(p) && isBear(c) && atSwingHigh(cs, i - 1, high, tol)) {
    if (c.open >= p.close - tol && c.close <= p.open && body(c) > body(p) && body(c) >= MIN_BODY_ATR * atr) return "bearEngulf";
    if (isStrong(p, atr) && c.open >= p.close - tol && c.close < p.close - body(p) / 2 && c.close > p.open) return "darkCloud";
    if (Math.abs(p.high - c.high) <= tol && range(p) >= MIN_RANGE_ATR * atr && range(c) >= MIN_RANGE_ATR * atr) return "tweezerTop";
  }
  return null;
};

const threeBar: Detector = (cs, i, atr) => {
  if (i < 2) return null;
  const [a, b, c] = [cs[i - 2], cs[i - 1], cs[i]];
  const tol = TOL_ATR * atr;
  const small = body(b) <= 0.4 * body(a);

  if (isBear(a) && isStrong(a, atr) && small && Math.max(b.open, b.close) <= mid(a) && isBull(c) && c.close >= mid(a)) {
    if (atSwingLow(cs, i - 2, Math.min(a.low, b.low, c.low), tol)) return "morningStar";
  }
  if (isBull(a) && isStrong(a, atr) && small && Math.min(b.open, b.close) >= mid(a) && isBear(c) && c.close <= mid(a)) {
    if (atSwingHigh(cs, i - 2, Math.max(a.high, b.high, c.high), tol)) return "eveningStar";
  }

  const soldiers = [a, b, c].every((x) => isBull(x) && isStrong(x, atr) && upperWick(x) <= 0.3 * range(x));
  if (soldiers && b.close > a.close && c.close > b.close && b.open >= a.open && b.open <= a.close + tol && c.open >= b.open && c.open <= b.close + tol) {
    return "threeSoldiers";
  }
  const crows = [a, b, c].every((x) => isBear(x) && isStrong(x, atr) && lowerWick(x) <= 0.3 * range(x));
  if (crows && b.close < a.close && c.close < b.close && b.open <= a.open && b.open >= a.close - tol && c.open <= b.open && c.open >= b.close - tol) {
    return "threeCrows";
  }
  return null;
};

const BARS: Record<PatternKind, number> = {
  bullEngulf: 2,
  bearEngulf: 2,
  morningStar: 3,
  eveningStar: 3,
  hammer: 1,
  shootingStar: 1,
  piercing: 2,
  darkCloud: 2,
  threeSoldiers: 3,
  threeCrows: 3,
  tweezerBottom: 2,
  tweezerTop: 2,
};

const BULL_KINDS = new Set<PatternKind>(["bullEngulf", "morningStar", "hammer", "piercing", "threeSoldiers", "tweezerBottom"]);

export const patternDir = (kind: PatternKind): Dir => (BULL_KINDS.has(kind) ? "bull" : "bear");

function build(candles: readonly Candle[], i: number, kind: PatternKind): CandlePattern {
  const first = i - BARS[kind] + 1;
  const part = candles.slice(first, i + 1);
  return {
    kind,
    dir: patternDir(kind),
    index: i,
    start: candles[first].time,
    time: candles[i].time,
    low: Math.min(...part.map((c) => c.low)),
    high: Math.max(...part.map((c) => c.high)),
    strength: STRENGTH[kind],
  };
}

/** Strongest pattern completed by each closed candle. Pass closed candles only. */
export function detectPatterns(candles: readonly Candle[]): CandlePattern[] {
  const atr = atrSeries(candles);
  const out: CandlePattern[] = [];
  for (let i = ATR_LEN; i < candles.length; i++) {
    const a = atr[i - 1];
    if (!(a > 0)) continue;
    const found = [threeBar, twoBar, pinBar]
      .map((detect) => detect(candles, i, a))
      .filter((k): k is PatternKind => k !== null)
      .sort((x, y) => STRENGTH[y] - STRENGTH[x] || BARS[y] - BARS[x]);
    if (found.length) out.push(build(candles, i, found[0]));
  }
  return out;
}

import type { AdrBucket, AdrState, Candle } from '../types.js';
import { REACTION_RULES as R } from './rules.js';

const DAY = 86400;
const dayOf = (t: number) => Math.floor(t / DAY);

export interface DayRange {
  day: number;
  high: number;
  low: number;
  /** index of the first candle of the day */
  start: number;
}

/** Group candles into UTC days. Pure; the last day may be incomplete. */
export function groupDays(candles: readonly Candle[]): DayRange[] {
  const days: DayRange[] = [];
  candles.forEach((c, i) => {
    const d = dayOf(c.time);
    const cur = days[days.length - 1];
    if (cur && cur.day === d) {
      days[days.length - 1] = { ...cur, high: Math.max(cur.high, c.high), low: Math.min(cur.low, c.low) };
    } else {
      days.push({ day: d, high: c.high, low: c.low, start: i });
    }
  });
  return days;
}

const rangeOf = (d: DayRange) => d.high - d.low;

/** False for daily candles, where a bar is the whole day and "used so far" has no meaning. */
export function isIntraday(days: readonly DayRange[]): boolean {
  return days.some((d, i) => i < days.length - 1 && days[i + 1].start - d.start > 1);
}

/** Mean range of up to `adrDays` completed days before index `dayIdx`; null when too few. */
export function adrBefore(days: readonly DayRange[], dayIdx: number): number | null {
  const from = Math.max(0, dayIdx - R.adrDays);
  const past = days.slice(from, dayIdx);
  if (past.length < R.minAdrDays) return null;
  return past.reduce((sum, d) => sum + rangeOf(d), 0) / past.length;
}

export function adrBucket(used: number): AdrBucket {
  if (used < 0.5) return 'lt50';
  if (used < 0.8) return 'r50_80';
  if (used < 1) return 'r80_100';
  return 'gt100';
}

/**
 * ADR usage at a bar, using only bars strictly before `index`. `na` for daily
 * candles (a daily bar is the whole day) or when history is too short.
 */
export function adrBucketAt(candles: readonly Candle[], days: readonly DayRange[], index: number): AdrBucket {
  if (!isIntraday(days)) return 'na';
  const dayIdx = dayIndexOf(days, index);
  const adr = dayIdx < 0 ? null : adrBefore(days, dayIdx);
  if (adr === null || adr <= 0) return 'na';
  const start = days[dayIdx].start;
  if (index <= start) return adrBucket(0);
  let high = -Infinity;
  let low = Infinity;
  for (let i = start; i < index; i++) {
    high = Math.max(high, candles[i].high);
    low = Math.min(low, candles[i].low);
  }
  return adrBucket((high - low) / adr);
}

function dayIndexOf(days: readonly DayRange[], index: number): number {
  for (let d = days.length - 1; d >= 0; d--) if (days[d].start <= index) return d;
  return -1;
}

/** Live ADR state from the closed candles; the last day is today. Null for daily candles or short history. */
export function adrState(candles: readonly Candle[]): AdrState | null {
  const days = groupDays(candles);
  if (days.length < 2) return null;
  const todayIdx = days.length - 1;
  const today = days[todayIdx];
  if (!isIntraday(days)) return null;
  const adr = adrBefore(days, todayIdx);
  if (adr === null || adr <= 0) return null;
  const range = rangeOf(today);
  return {
    adr,
    used: range / adr,
    todayHigh: today.high,
    todayLow: today.low,
    projectedLow: today.high - adr,
    projectedHigh: today.low + adr,
    days: Math.min(R.adrDays, todayIdx),
  };
}

/**
 * Chance that today's final range stretches to cover a zone's near edge,
 * given the range already printed. Past days only; null with too few of them.
 */
export function reachProbability(
  days: readonly DayRange[],
  todayHigh: number,
  todayLow: number,
  edge: number,
): number | null {
  const extension = Math.max(0, edge - todayHigh, todayLow - edge);
  if (extension === 0) return 1;
  const sofar = todayHigh - todayLow;
  const finals = days.slice(0, -1).map(rangeOf);
  const reached = finals.filter((r) => r >= sofar);
  if (reached.length < R.minAdrDays) return null;
  return reached.filter((r) => r >= sofar + extension).length / reached.length;
}

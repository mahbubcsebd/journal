import { utcOffset } from '../analysis/sessions.js';
import type { Candle } from '../types.js';

/**
 * Key highs and lows of the D.A.T framework, built from the full candle history
 * (not the 500-bar analysis window, which often misses a whole previous week):
 * previous day and week high/low, and the last finished Sydney, Tokyo, London and
 * New York session high/low.
 *
 * Day and week roll at 17:00 New York time, the forex day the OANDA chart uses.
 */

export type MarkedLevelKind =
  | 'PDH'
  | 'PDL'
  | 'PWH'
  | 'PWL'
  | 'SYD_H'
  | 'SYD_L'
  | 'TKY_H'
  | 'TKY_L'
  | 'LDN_H'
  | 'LDN_L'
  | 'NY_H'
  | 'NY_L';

export interface MarkedLevel {
  kind: MarkedLevelKind;
  price: number;
}

type SessionName = 'SYD' | 'TKY' | 'LDN' | 'NY';

interface FullSession {
  name: SessionName;
  zone: 'utc' | 'london' | 'newyork';
  /** clock hours [from, to) in the zone; from > to wraps past midnight */
  from: number;
  to: number;
}

/** Whole sessions (not the 3-hour kill zones). Sydney is kept in UTC: its DST runs opposite to the north. */
export const FULL_SESSIONS: readonly FullSession[] = [
  { name: 'SYD', zone: 'utc', from: 21, to: 6 },
  { name: 'TKY', zone: 'utc', from: 0, to: 9 },
  { name: 'LDN', zone: 'london', from: 8, to: 17 },
  { name: 'NY', zone: 'newyork', from: 8, to: 17 },
];

const HOUR = 3600;
const DAY = 86400;
/** Shift that moves 17:00 New York to midnight. */
const FX_DAY_SHIFT = 7 * HOUR;
/** 1970-01-01 was a Thursday; +3 days makes forex weeks start on Sunday 17:00 NY. */
const WEEK_ALIGN_DAYS = 3;

export function fxDayOf(t: number): number {
  return Math.floor((t + utcOffset('newyork', t) + FX_DAY_SHIFT) / DAY);
}

export function fxWeekOf(t: number): number {
  return Math.floor((fxDayOf(t) + WEEK_ALIGN_DAYS) / 7);
}

export function inFullSession(s: FullSession, t: number): boolean {
  const hour = Math.floor((((t + utcOffset(s.zone, t)) % DAY) + DAY) % DAY / HOUR);
  return s.from < s.to ? hour >= s.from && hour < s.to : hour >= s.from || hour < s.to;
}

interface Box {
  high: number;
  low: number;
}

interface Period extends Box {
  key: number;
}

const extend = (b: Box | null, k: Candle): Box => (b ? { high: Math.max(b.high, k.high), low: Math.min(b.low, k.low) } : { high: k.high, low: k.low });

/**
 * Returns a function that, called with increasing candle indexes, gives the key
 * levels known once that candle has closed. Each call only reads candles up to `i`.
 */
export function createKeyLevelTracker(candles: readonly Candle[]) {
  let next = 0;
  let day: Period | null = null;
  let prevDay: Box | null = null;
  let week: Period | null = null;
  let prevWeek: Box | null = null;
  const live = new Map<SessionName, Box | null>();
  const done = new Map<SessionName, Box>();

  const roll = (cur: Period | null, key: number, k: Candle): { cur: Period; finished: Box | null } =>
    cur && cur.key === key ? { cur: { key, ...extend(cur, k) }, finished: null } : { cur: { key, high: k.high, low: k.low }, finished: cur };

  const step = (k: Candle) => {
    const d = roll(day, fxDayOf(k.time), k);
    day = d.cur;
    if (d.finished) prevDay = d.finished;
    const w = roll(week, fxWeekOf(k.time), k);
    week = w.cur;
    if (w.finished) prevWeek = w.finished;
    for (const s of FULL_SESSIONS) {
      const box = live.get(s.name) ?? null;
      if (inFullSession(s, k.time)) live.set(s.name, extend(box, k));
      else if (box) {
        done.set(s.name, box);
        live.set(s.name, null);
      }
    }
  };

  return (i: number): MarkedLevel[] => {
    while (next <= i && next < candles.length) step(candles[next++]);
    const out: MarkedLevel[] = [];
    if (prevDay) out.push({ kind: 'PDH', price: prevDay.high }, { kind: 'PDL', price: prevDay.low });
    if (prevWeek) out.push({ kind: 'PWH', price: prevWeek.high }, { kind: 'PWL', price: prevWeek.low });
    for (const [name, b] of done) {
      out.push({ kind: `${name}_H` as MarkedLevelKind, price: b.high }, { kind: `${name}_L` as MarkedLevelKind, price: b.low });
    }
    return out;
  };
}

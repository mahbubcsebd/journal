import type { SessionBox } from '../types.js';

/**
 * Trading sessions, written as clock hours of the city that opens them so the
 * windows follow daylight saving time. Tokyo has no DST, so Asia stays in UTC.
 * Candle times must be real UTC (Exness server time is UTC).
 */
type Zone = 'utc' | 'london' | 'newyork';

export interface SessionRule {
  name: SessionBox['name'];
  zone: Zone;
  /** local clock hours [from, to) */
  from: number;
  to: number;
}

export const SESSIONS: readonly SessionRule[] = [
  { name: 'asia', zone: 'utc', from: 0, to: 6 },
  { name: 'london', zone: 'london', from: 7, to: 10 },
  { name: 'newyork', zone: 'newyork', from: 7, to: 10 },
];

const HOUR = 3600;
const DAY = 86400;
const MARCH = 2;
const OCTOBER = 9;
const NOVEMBER = 10;
const NEW_YORK_STANDARD_OFFSET = -5 * HOUR;

const utc = (year: number, month: number, day: number, hour = 0) => Date.UTC(year, month, day, hour) / 1000;
const weekday = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).getUTCDay();
const firstSunday = (year: number, month: number) => 1 + ((7 - weekday(year, month, 1)) % 7);
const lastSunday = (year: number, month: number) => {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return lastDay - weekday(year, month, lastDay);
};

/** Start and end of daylight saving time in one year, as epoch seconds. */
function dstWindow(zone: Exclude<Zone, 'utc'>, year: number): [number, number] {
  // UK: last Sunday of March to last Sunday of October, switching at 01:00 UTC.
  if (zone === 'london') return [utc(year, MARCH, lastSunday(year, MARCH), 1), utc(year, OCTOBER, lastSunday(year, OCTOBER), 1)];
  // US: second Sunday of March to first Sunday of November, switching at 02:00 local time.
  return [utc(year, MARCH, firstSunday(year, MARCH) + 7, 7), utc(year, NOVEMBER, firstSunday(year, NOVEMBER), 6)];
}

interface OffsetSpan {
  from: number;
  to: number;
  offset: number;
}

function spanAt(zone: Exclude<Zone, 'utc'>, t: number): OffsetSpan {
  const year = new Date(t * 1000).getUTCFullYear();
  const [start, end] = dstWindow(zone, year);
  const standard = zone === 'london' ? 0 : NEW_YORK_STANDARD_OFFSET;
  if (t < start) return { from: utc(year, 0, 1), to: start, offset: standard };
  if (t < end) return { from: start, to: end, offset: standard + HOUR };
  return { from: end, to: utc(year + 1, 0, 1), offset: standard };
}

/** The offset only changes twice a year, so the last answer per zone is reused. */
const spanCache = new Map<Zone, OffsetSpan>();

/** Seconds to add to UTC to get the zone's clock time at epoch second `t`. */
export function utcOffset(zone: Zone, t: number): number {
  if (zone === 'utc') return 0;
  const cached = spanCache.get(zone);
  if (cached && t >= cached.from && t < cached.to) return cached.offset;
  const span = spanAt(zone, t);
  spanCache.set(zone, span);
  return span.offset;
}

export function inSession(rule: SessionRule, t: number): boolean {
  const hour = Math.floor(((t + utcOffset(rule.zone, t)) % DAY) / HOUR);
  return hour >= rule.from && hour < rule.to;
}

/** Calendar day in the session's own zone; one box per session per day. */
export function sessionDay(rule: SessionRule, t: number): number {
  return Math.floor((t + utcOffset(rule.zone, t)) / DAY);
}

/** UTC hour at which the session opens around time `t`. */
export function openHourUtc(rule: SessionRule, t: number): number {
  return rule.from - utcOffset(rule.zone, t) / HOUR;
}

export function sessionRule(name: SessionRule['name']): SessionRule {
  const rule = SESSIONS.find((s) => s.name === name);
  if (!rule) throw new Error(`Unknown session ${name}`);
  return rule;
}

/** London or New York open: the hours when the day's big moves usually start. */
export function isKillzone(t: number): boolean {
  return SESSIONS.some((s) => s.name !== 'asia' && inSession(s, t));
}

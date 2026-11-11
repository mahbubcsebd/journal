import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Candle } from '../types.js';
import { adrBucket, adrBucketAt, adrState, groupDays, reachProbability } from './adr.js';

const H = 3600;
const DAY = 86400;
/** `days` days of 4 bars; each day spans [base, base + range] */
function series(ranges: number[], base = 1000): Candle[] {
  const out: Candle[] = [];
  ranges.forEach((r, d) => {
    for (let k = 0; k < 4; k++) {
      const lo = base + (k === 0 ? 0 : 0);
      const hi = base + (k === 3 ? r : r / 2);
      out.push({ time: d * DAY + k * 6 * H, open: lo, high: hi, low: lo, close: hi });
    }
  });
  return out;
}

test('groupDays splits by UTC day and tracks the range', () => {
  const days = groupDays(series([10, 20]));
  assert.equal(days.length, 2);
  assert.equal(days[1].high - days[1].low, 20);
  assert.equal(days[1].start, 4);
});

test('ADR needs enough completed days', () => {
  assert.equal(adrState(series([10, 10, 10])), null);
});

test('ADR state: mean range, usage and projections', () => {
  const c = series([10, 10, 10, 10, 10, 10, 5]);
  const s = adrState(c);
  assert.ok(s);
  assert.equal(s.adr, 10);
  assert.equal(s.used, 0.5);
  assert.equal(s.projectedHigh, s.todayLow + 10);
  assert.equal(s.projectedLow, s.todayHigh - 10);
});

test('daily candles have no ADR usage', () => {
  const daily: Candle[] = Array.from({ length: 12 }, (_, d) => ({
    time: d * DAY,
    open: 100,
    high: 110,
    low: 100,
    close: 105,
  }));
  assert.equal(adrState(daily), null);
  assert.equal(adrBucketAt(daily, groupDays(daily), 8), 'na');
});

test('usage bucket at a bar only looks at earlier bars', () => {
  const c = series([10, 10, 10, 10, 10, 10, 10]);
  const days = groupDays(c);
  const firstBarOfLastDay = days[6].start;
  assert.equal(adrBucketAt(c, days, firstBarOfLastDay), 'lt50');
  const before = adrBucketAt(c, days, firstBarOfLastDay + 3);
  const changed = c.map((k, i) => (i > firstBarOfLastDay + 3 ? { ...k, high: k.high + 500 } : k));
  assert.equal(adrBucketAt(changed, groupDays(changed), firstBarOfLastDay + 3), before);
});

test('adrBucket edges', () => {
  assert.deepEqual([0.49, 0.5, 0.79, 0.8, 0.99, 1].map(adrBucket), ['lt50', 'r50_80', 'r50_80', 'r80_100', 'r80_100', 'gt100']);
});

test('reach: an edge already inside today range is certain', () => {
  const days = groupDays(series([10, 10, 10, 10, 10, 10, 6]));
  assert.equal(reachProbability(days, 1006, 1000, 1003), 1);
});

test('reach: share of past days that stretched far enough', () => {
  const days = groupDays(series([6, 8, 10, 12, 14, 20, 5]));
  // today range 5, edge 8 above the low -> needs a final range of 8; days >=5: 6 (all), >=8: 5 of 6
  assert.equal(reachProbability(days, 1005, 1000, 1008), 5 / 6);
});

test('reach: too few comparable days -> null', () => {
  const days = groupDays(series([6, 6, 6, 6, 6, 6, 5]));
  assert.equal(reachProbability(days, 1020, 1000, 1030), null);
});

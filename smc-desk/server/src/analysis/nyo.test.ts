import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candle } from '../types.js';
import { analyze } from './engine.js';
import { findNewYorkMidnightOpen, isAlignedWithNyo, nyDayOf } from './nyo.js';

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

function bar(iso: string, open: number, close = open): Candle {
  return { time: at(iso), open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close };
}

test('findNewYorkMidnightOpen resolves 05:00 UTC in winter EST', () => {
  const candles: Candle[] = [
    bar('2026-11-11T04:45:00Z', 2600, 2605), // 23:45 EST previous NY day
    bar('2026-11-11T05:00:00Z', 2612, 2618), // 00:00 EST current NY day
    bar('2026-11-11T05:15:00Z', 2618, 2620),
  ];
  assert.notEqual(nyDayOf(candles[0].time), nyDayOf(candles[1].time));
  assert.deepEqual(findNewYorkMidnightOpen(candles), { price: 2612, fromTime: candles[1].time });
});

test('findNewYorkMidnightOpen resolves 04:00 UTC in summer EDT', () => {
  const candles: Candle[] = [
    bar('2026-07-01T03:45:00Z', 2310, 2312), // 23:45 EDT previous NY day
    bar('2026-07-01T04:00:00Z', 2315, 2318), // 00:00 EDT current NY day
    bar('2026-07-01T04:15:00Z', 2318, 2321),
  ];
  assert.notEqual(nyDayOf(candles[0].time), nyDayOf(candles[1].time));
  assert.deepEqual(findNewYorkMidnightOpen(candles), { price: 2315, fromTime: candles[1].time });
  assert.equal(findNewYorkMidnightOpen([]), null);
});

test('isAlignedWithNyo checks discount for buys and premium for sells', () => {
  assert.equal(isAlignedWithNyo('bull', 2608, 2612), true);
  assert.equal(isAlignedWithNyo('bull', 2612, 2612), true);
  assert.equal(isAlignedWithNyo('bull', 2615, 2612), false);
  assert.equal(isAlignedWithNyo('bear', 2615, 2612), true);
  assert.equal(isAlignedWithNyo('bear', 2608, 2612), false);
});

test('analyze emits NYO level on intraday timeframes and omits it on D1', () => {
  const base = at('2026-11-09T00:00:00Z');
  const m15: Candle[] = Array.from({ length: 80 }, (_, i) => ({
    time: base + i * 900,
    open: 2600 + i * 0.5,
    high: 2602 + i * 0.5,
    low: 2599 + i * 0.5,
    close: 2601 + i * 0.5,
  }));
  const intra = analyze(m15, { symbol: 'XAUUSD', tf: 'M15' });
  assert.equal(intra.levels.some((l) => l.kind === 'NYO'), true);

  const daily: Candle[] = Array.from({ length: 80 }, (_, i) => ({
    time: base + i * 86400,
    open: 2600 + i,
    high: 2610 + i,
    low: 2595 + i,
    close: 2605 + i,
  }));
  const d1 = analyze(daily, { symbol: 'XAUUSD', tf: 'D1' });
  assert.equal(d1.levels.some((l) => l.kind === 'NYO'), false);
});


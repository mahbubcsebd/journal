import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forwardFrom } from './forwardPaper.js';
import type { Candle } from './types.js';

/** One day's H1 candles: a flat Asia range then a clean bullish London breakout to +2R. */
function breakoutDay(day: number): Candle[] {
  const h = (hour: number, open: number, high: number, low: number, close: number): Candle => ({ time: day + hour * 3600, open, high, low, close, volume: 1 });
  const asia = Array.from({ length: 6 }, (_, i) => h(i, 101, 102, 100, 101)); // range 100–102, mid 101
  return [...asia, h(7, 101, 103.2, 101, 103), h(8, 103, 108, 102.5, 107.5)]; // entry 103, stop 101, 2R=107 hit
}

const DAY = (y: number, m: number, d: number) => Date.UTC(y, m, d) / 1000;

test('forwardFrom counts only breakouts on or after the since date', () => {
  const candles = [...breakoutDay(DAY(2026, 10, 2)), ...breakoutDay(DAY(2026, 11, 4))]; // Nov 2 + Dec 4
  const since = DAY(2026, 11, 1); // 1 Dec → only the Dec 4 day counts
  const r = forwardFrom(candles, 'XAUUSD', 'H1', since, { spread: 0 });
  assert.equal(r.result.stats.trades, 1);
  assert.equal(r.result.trades[0].resultR, 2);
  assert.ok(r.from >= since);
});

test('forwardFrom with a since after all candles yields no trades', () => {
  const candles = breakoutDay(DAY(2026, 10, 2));
  const r = forwardFrom(candles, 'XAUUSD', 'H1', DAY(2026, 11, 1));
  assert.equal(r.result.stats.trades, 0);
  assert.equal(r.candles, 0);
});

test('forwardFrom applies the realistic default spread per symbol', () => {
  const candles = breakoutDay(DAY(2026, 11, 4));
  assert.equal(forwardFrom(candles, 'XAUUSD', 'H1', 0).spread, 0.2);
  assert.equal(forwardFrom(candles, 'EURUSD', 'H1', 0).spread, 0.0001);
  assert.equal(forwardFrom(candles, 'XAUUSD', 'H1', 0, { spread: 0.5 }).spread, 0.5);
});

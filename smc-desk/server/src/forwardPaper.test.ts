import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forwardFrom, forwardSwingFrom } from './forwardPaper.js';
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

// --- swing Donchian forward ---
const D1 = Date.UTC(2025, 0, 1) / 1000;
const d = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: D1 + i * 86_400, open, high, low, close, volume: 1 });
// Prior channel 100–102; bar 3 breaks it, enters at bar 4 open (103), target 107 hit same bar → +2R.
const swingSeries = [d(0, 101, 102, 100, 101), d(1, 101, 102, 100, 101), d(2, 101, 102, 100, 101), d(3, 101, 103.2, 101, 103), d(4, 103, 108, 103, 107.5), d(5, 107, 108, 106, 107)];

test('forwardSwingFrom keeps the breakout when since is before entry', () => {
  const r = forwardSwingFrom(swingSeries, 'XAUUSD', 'D1', swingSeries[0].time, { lookback: 3, spread: 0 });
  assert.equal(r.result.stats.trades, 1);
  assert.equal(r.result.trades[0].resultR, 2);
  assert.equal(r.lookback, 3);
  assert.equal(r.stopMode, 'mid');
});

test('forwardSwingFrom drops a trade that entered before since (out-of-sample only)', () => {
  const r = forwardSwingFrom(swingSeries, 'XAUUSD', 'D1', swingSeries[5].time, { lookback: 3, spread: 0 });
  assert.equal(r.result.stats.trades, 0);
});

test('forwardSwingFrom reports the forward window and default XAUUSD spread', () => {
  const r = forwardSwingFrom(swingSeries, 'XAUUSD', 'D1', swingSeries[3].time, { lookback: 3 });
  assert.equal(r.spread, 0.2);
  assert.equal(r.from, swingSeries[3].time);
  assert.equal(r.candles, 3); // bars 3,4,5
});

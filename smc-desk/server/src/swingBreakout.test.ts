import assert from 'node:assert/strict';
import { test } from 'node:test';
import { donchianBreakout } from './swingBreakout.js';
import type { Candle } from './types.js';

const D1 = Date.UTC(2025, 0, 1) / 1000;
const d = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: D1 + i * 86_400, open, high, low, close, volume: 1 });
// Prior channel: high 102, low 100 over the last 3 bars.
const flat = [d(0, 101, 102, 100, 101), d(1, 101, 102, 100, 101), d(2, 101, 102, 100, 101)];

test('breaks the prior channel high, enters next open, stop at channel mid, 2R target', () => {
  const r = donchianBreakout([...flat, d(3, 101, 103.2, 101, 103), d(4, 103, 103.5, 102.5, 103), d(5, 103, 108, 103, 107.5)], 'D1', { lookback: 3 });
  assert.equal(r.stats.trades, 1);
  assert.equal(r.trades[0].dir, 'bull');
  assert.equal(r.trades[0].stop, 101); // mid of 100–102
  assert.equal(r.trades[0].resultR, 2); // entry 103, risk 2, target 107, bar hits 108
});

test('opposite-band stop mode stops at the far channel edge', () => {
  const r = donchianBreakout([...flat, d(3, 101, 103.2, 101, 103), d(4, 103, 103.5, 102.5, 103), d(5, 103, 110, 103, 109.5)], 'D1', { lookback: 3, stopMode: 'opp' });
  assert.equal(r.trades[0].stop, 100); // lower band
  assert.equal(r.trades[0].resultR, 2); // entry 103, risk 3, target 109, bar hits 110
});

test('no swing trades below H4 (that is the session breakout’s job)', () => {
  const r = donchianBreakout([...flat, d(3, 101, 103.2, 101, 103), d(4, 103, 108, 103, 107.5)], 'M15', { lookback: 3 });
  assert.equal(r.stats.trades, 0);
});

test('closes at market after maxHoldBars when neither stop nor target is hit', () => {
  const r = donchianBreakout(
    [...flat, d(3, 101, 103.2, 101, 103), d(4, 103, 104, 103, 103.5), d(5, 103.5, 104, 103, 103.5)],
    'D1',
    { lookback: 3, maxHoldBars: 1 },
  );
  assert.equal(r.trades[0].resultR, 0.25); // exit at bar-5 open 103.5, (103.5-103)/2 = 0.25R
});

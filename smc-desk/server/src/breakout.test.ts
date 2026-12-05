import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tryFillPending } from './backtest.js';
import { londonBreakout, nyBreakout } from './breakout.js';
import type { Candle, Setup } from './types.js';

/** 2 Jan 2025, winter: London 07:00–10:00 UTC. */
const DAY = Date.UTC(2025, 0, 2) / 1000;
const h = (hour: number, open: number, high: number, low: number, close: number): Candle => ({ time: DAY + hour * 3600, open, high, low, close, volume: 1 });
const asia = Array.from({ length: 6 }, (_, i) => h(i, 101, 102, 100, 101));

test('takes the first London close outside the Asia range, stop at mid-range, 2R target', () => {
  const r = londonBreakout([...asia, h(6, 101, 101.5, 100.5, 101), h(7, 101, 103.2, 101, 103), h(8, 103, 104, 102.5, 103.5), h(9, 103.5, 108, 103, 107.5)], 'H1');
  assert.equal(r.stats.trades, 1);
  assert.equal(r.trades[0].dir, 'bull');
  assert.equal(r.trades[0].stop, 101);
  assert.equal(r.trades[0].resultR, 2);
});

test('closes at market at 21:00 UTC when neither stop nor target is hit', () => {
  const quiet = Array.from({ length: 12 }, (_, i) => h(9 + i, 103.5, 104, 103, 103.5));
  const r = londonBreakout([...asia, h(7, 101, 103.2, 101, 103), h(8, 103, 104, 102.5, 103.5), ...quiet, h(21, 104, 104, 104, 104)], 'H1');
  assert.equal(r.trades[0].resultR, 0.5);
});

test('New York breakout trades the London range in the New York window (winter: 12:00 UTC)', () => {
  const london = [h(7, 101, 102, 100, 101), h(8, 101, 102, 100, 101), h(9, 101, 102, 100, 101)];
  const r = nyBreakout([...asia, ...london, h(10, 101, 101.5, 100.5, 101), h(12, 101, 103.2, 101, 103), h(13, 103, 108, 102.5, 107.5)], 'H1');
  assert.equal(r.stats.trades, 1);
  assert.equal(r.trades[0].dir, 'bull');
  assert.equal(r.trades[0].stop, 101);
});

test('targetR option changes the reward target', () => {
  // entry 103, stop 101 (mid of 100–102 Asia), risk 2 → 2R = 107, 3R = 109; last candle hits 110.
  const base = [...asia, h(7, 101, 103.2, 101, 103), h(8, 103, 104, 102.5, 103.5), h(9, 103.5, 110, 103, 109.5)];
  assert.equal(londonBreakout(base, 'H1', { targetR: 2 }).trades[0].resultR, 2);
  assert.equal(londonBreakout(base, 'H1', { targetR: 3 }).trades[0].resultR, 3);
});

test('skips timeframes above H1', () => {
  assert.equal(londonBreakout(asia, 'H4').stats.trades, 0);
});

test('killzone keeps a limit order unfilled outside London and New York', () => {
  const setup = { dir: 'bull', entry: 100, stop: 99, target: 103, zoneTop: 100, zoneBottom: 99 } as Setup;
  const pending = { setup, signalTime: DAY, index: 0 };
  const config = { spread: 0, commissionR: 0, partialTp: false, breakEven: false, killzone: true };
  assert.equal(tryFillPending(pending, h(3, 100.5, 101, 99.8, 100.2), 1, config).status, 'pending');
  assert.equal(tryFillPending(pending, h(8, 100.5, 101, 99.8, 100.2), 1, config).status, 'opened');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_BACKTEST_CONFIG } from './backtest.js';
import { datBacktest, openAtMarket, variantResult } from './datBacktest.js';
import type { PatternContext } from './dat/dat.js';
import type { Candle, DatBacktestTrade } from './types.js';

const trigger: PatternContext = {
  kind: 'bullEngulf',
  dir: 'bull',
  index: 10,
  start: 0,
  time: 60,
  low: 95,
  high: 101,
  strength: 3,
  factors: ['ob', 'location'],
  atArea: true,
};
const signal = { plan: { entry: 100, stop: 94.8, target: 110, rr: 1.9 }, dir: 'bull' as const, trigger, signalTime: 60 };
const k: Candle = { time: 120, open: 100.5, high: 101, low: 100, close: 100.8 };

test('openAtMarket enters at next open plus spread for buys and recomputes reward', () => {
  const open = openAtMarket(signal, k, { ...DEFAULT_BACKTEST_CONFIG, spread: 0.5 });
  assert.ok(open);
  assert.equal(open.setup.entry, 101);
  assert.equal(open.entryTime, 120);
  assert.ok(Math.abs(open.setup.rr - 9 / 6.2) < 1e-9);
});

test('openAtMarket skips when price already gapped past the stop', () => {
  assert.equal(openAtMarket(signal, { ...k, open: 94 }, DEFAULT_BACKTEST_CONFIG), null);
});

test('variantResult groups by pattern and splits recent trades', () => {
  const trade = (entryTime: number, resultR: number, pattern: string): DatBacktestTrade => ({
    dir: 'bull',
    grade: 'A',
    entry: 1,
    stop: 0,
    target: 2,
    rr: 1,
    signalTime: entryTime,
    entryTime,
    exitTime: entryTime,
    resultR,
    pattern,
    confluence: 2,
  });
  const r = variantResult([trade(10, 2, 'hammer'), trade(20, -1, 'hammer'), trade(30, 2, 'bullEngulf')], 1, 20);
  assert.equal(r.stats.trades, 3);
  assert.equal(r.stats.cancelled, 1);
  assert.equal(r.byPattern.hammer.trades, 2);
  assert.equal(r.recent.stats.trades, 2);
  assert.equal(r.byDir.bear.trades, 0);
});

test('datBacktest runs end to end on synthetic swings without look-ahead errors', async () => {
  const candles: Candle[] = Array.from({ length: 400 }, (_, i) => {
    const base = 2000 + 30 * Math.sin(i / 12) + i * 0.05;
    const open = base + Math.sin(i * 1.7) * 2;
    const close = base + Math.cos(i * 1.3) * 2;
    return { time: i * 900, open, high: Math.max(open, close) + 1.5, low: Math.min(open, close) - 1.5, close };
  });
  const r = await datBacktest(candles, 'XAUUSD', 'M15', 2);
  assert.equal(r.candles, 400);
  for (const v of [r.dat, r.trigger]) {
    for (const t of v.trades) {
      assert.ok(t.entryTime > t.signalTime, 'entry is after the signal candle');
      assert.ok(Number.isFinite(t.resultR));
    }
  }
});

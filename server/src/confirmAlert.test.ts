import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmedNow } from './confirmAlert.js';
import type { Analysis, Candle } from './types.js';

const candle = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 1 });

/** Falling candles into a buy zone at 99–101, closed by a bullish engulfing candle. */
const candles: Candle[] = [
  ...Array.from({ length: 20 }, (_, i) => candle(i + 1, 130 - i, 130.5 - i, 128.8 - i, 129 - i)),
  candle(21, 110, 110.2, 103, 103.5),
  candle(22, 103.5, 103.8, 100, 100.4),
  candle(23, 100.2, 106, 99.8, 105.5),
];

const analysis = {
  setup: { obId: 'ob1', dir: 'bull', zoneTop: 101, zoneBottom: 99, stop: 98, target: 120 },
  orderBlocks: [{ id: 'ob1', createdTime: 10 }],
} as unknown as Analysis;

test('reports a confirmation on the last closed candle', () => {
  const found = confirmedNow(analysis, candles);
  assert.equal(found?.key, 'ob1:23');
  assert.ok(found && found.stop < 99.8);
});

test('stays quiet once the confirmation is no longer the last candle', () => {
  assert.equal(confirmedNow(analysis, [...candles, candle(24, 105.5, 106, 105, 105.8)]), null);
});

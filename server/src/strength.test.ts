import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCurrencyStrength, pairReturnPct } from './strength.js';
import type { Candle } from './types.js';

function series(start: number, end: number, count = 26): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const price = start + ((end - start) * i) / (count - 1);
    return { time: 1_700_000_000 + i * 3600, open: price, high: price, low: price, close: price };
  });
}

test('pairReturnPct computes percentage change over lookback and ignores empty series', () => {
  assert.equal(pairReturnPct([], 24), null);
  const c = series(100, 102, 10);
  const pct = pairReturnPct(c, 24);
  assert.equal(pct !== null && Math.abs(pct - 2) < 1e-9, true);
});

test('computeCurrencyStrength ranks strongest and weakest currencies deterministically without mutation', () => {
  const input: Record<string, Candle[]> = {
    EURUSD: series(1.1, 1.111), // +1.0% -> EUR +, USD -
    GBPUSD: series(1.3, 1.313), // +1.0% -> GBP +, USD -
    USDJPY: series(150, 148.5), // -1.0% -> USD -, JPY +
    XAUUSD: series(4000, 4080), // +2.0% -> XAU +, USD -
  };
  const snap = JSON.stringify(input);

  const rows = computeCurrencyStrength(input, 24);
  assert.equal(JSON.stringify(input), snap);
  assert.equal(rows[0].currency, 'XAU');
  assert.equal(rows[rows.length - 1].currency, 'USD');
  assert.equal(rows[0].score > 80, true);
  assert.equal(rows[rows.length - 1].score < 30, true);
  assert.equal(rows[rows.length - 1].changePct < 0, true);
  assert.equal(rows.find((r) => r.currency === 'USD')?.pairsUsed, 4);
});

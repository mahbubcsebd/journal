import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candle } from '../types.js';
import { findInducements, isInducementSweptForOb, type ObForInducement } from './inducement.js';

const BASE = 1_700_000_000;
const MIN15 = 900;

function mkCandles(rows: [number, number, number, number][]): Candle[] {
  return rows.map(([open, high, low, close], i) => ({
    time: BASE + i * MIN15,
    open,
    high,
    low,
    close,
  }));
}

test('findInducements detects unswept minor low above bullish OB without mutating inputs', () => {
  // Bullish OB at idx 1 (98..100), rally forms 2-bar minor swing low at idx 5 (low = 105 > 100), price stays above 105.
  const candles = mkCandles([
    [101, 102, 99, 99.5],
    [99.5, 100, 98, 98.5], // idx 1: bullish OB
    [98.5, 104, 98.5, 103.5],
    [103.5, 107.5, 105.5, 107], // idx 3: break / rally high
    [107, 107.5, 105.6, 106],
    [106, 106.5, 105, 105.8], // idx 5: 2-bar minor swing low (105)
    [105.8, 108, 105.5, 107.5],
    [107.5, 109, 107, 108.5], // idx 7: confirms idx 5
    [108.5, 109.5, 106.5, 107.5],
  ]);
  const ob: ObForInducement = {
    id: 'ob-bull-1',
    dir: 'bull',
    top: 100,
    bottom: 98,
    index: 1,
    createdIndex: 3,
    mitigated: false,
    mitigatedIndex: -1,
  };
  const snap = JSON.stringify(candles);

  const idms = findInducements(candles, [ob]);
  assert.equal(JSON.stringify(candles), snap);
  assert.equal(idms.length, 1);
  assert.equal(idms[0].price, 105);
  assert.equal(idms[0].swept, false);
  assert.equal(isInducementSweptForOb(idms, ob.id), false);
});

test('findInducements marks swept=true when price wicks through inducement before OB', () => {
  // Bearish OB at idx 1 (110..112), drop forms 2-bar minor swing high at idx 5 (high = 106.5 < 110), idx 8 wicks 107.2 > 106.5.
  const candles = mkCandles([
    [109, 111, 108.5, 110.5],
    [110.5, 112, 110, 111.5], // idx 1: bearish OB
    [111.5, 111.6, 106, 106.5],
    [106.5, 105.5, 104, 104.5], // idx 3: lower than idx 5 high
    [104.5, 105.2, 104, 105],
    [105, 106.5, 104.5, 105.2], // idx 5: 2-bar minor swing high (106.5)
    [105.2, 105.4, 103.5, 104],
    [104, 104.5, 103, 104.2], // idx 7: confirms idx 5
    [104.2, 107.2, 104, 105], // idx 8: sweeps IDM at 106.5
  ]);
  const ob: ObForInducement = {
    id: 'ob-bear-1',
    dir: 'bear',
    top: 112,
    bottom: 110,
    index: 1,
    createdIndex: 3,
    mitigated: false,
    mitigatedIndex: -1,
  };

  const idms = findInducements(candles, [ob]);
  assert.equal(idms.length, 1);
  assert.equal(idms[0].price, 106.5);
  assert.equal(idms[0].swept, true);
  assert.equal(idms[0].sweptTime, candles[8].time);
  assert.equal(isInducementSweptForOb(idms, ob.id), true);
});

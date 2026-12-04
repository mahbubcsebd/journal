import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candle } from '../types.js';
import { findSmtDivergence, smtPeerFor } from './smt.js';

const BASE = 1_700_000_000;
const M15 = 900;

function series(highs: number[], lows: number[]): Candle[] {
  return highs.map((high, i) => ({
    time: BASE + i * M15,
    open: (high + lows[i]) / 2,
    high,
    low: lows[i],
    close: (high + lows[i]) / 2,
  }));
}

function buildBaselinePair(len = 40): { h1: number[]; l1: number[]; h2: number[]; l2: number[] } {
  const h1 = new Array<number>(len).fill(1.105);
  const l1 = new Array<number>(len).fill(1.1);
  const h2 = new Array<number>(len).fill(1.305);
  const l2 = new Array<number>(len).fill(1.3);
  return { h1, l1, h2, l2 };
}

test('smtPeerFor maps correlated positive and inverse SMT pairs', () => {
  assert.deepEqual(smtPeerFor('EURUSD'), { peer: 'GBPUSD', inverse: false });
  assert.deepEqual(smtPeerFor('GBPUSD'), { peer: 'EURUSD', inverse: false });
  assert.deepEqual(smtPeerFor('XAUUSDm'), { peer: 'DXY', inverse: true });
  assert.equal(smtPeerFor('BTCUSD'), null);
});

test('findSmtDivergence detects bullish EURUSD vs GBPUSD SMT and ignores future peer bars', () => {
  const { h1, l1, h2, l2 } = buildBaselinePair(40);
  // Two primary swing lows at idx 12 (1.090) and idx 26 (1.088 = Lower Low)
  for (let d = -5; d <= 5; d++) {
    l1[12 + d] = d === 0 ? 1.09 : 1.095 + Math.abs(d) * 0.001;
    l1[26 + d] = d === 0 ? 1.088 : 1.095 + Math.abs(d) * 0.001;
    // Correlated GBPUSD makes Higher Low near idx 26 (1.292 > 1.290)
    l2[12 + d] = d === 0 ? 1.29 : 1.296;
    l2[27 + d] = d === 0 ? 1.292 : 1.296; // 1 bar timing offset
  }
  const eurusd = series(h1, l1);
  const gbpusd = series(h2, l2);
  // Inject a future lower low AFTER primary cutoff to verify strict zero look-ahead filtering
  gbpusd.push({
    time: eurusd[eurusd.length - 1].time + M15,
    open: 1.29,
    high: 1.295,
    low: 1.25,
    close: 1.28,
  });

  const snap = JSON.stringify(eurusd);
  const smt = findSmtDivergence(eurusd, gbpusd, { peer: 'GBPUSD', inverse: false }, M15);
  assert.equal(JSON.stringify(eurusd), snap);
  assert.ok(smt);
  assert.equal(smt.dir, 'bull');
  assert.equal(smt.peer, 'GBPUSD');
  assert.equal(smt.primaryFrom, 1.09);
  assert.equal(smt.primaryTo, 1.088);
  assert.equal(smt.peerFrom, 1.29);
  assert.equal(smt.peerTo, 1.292);
});

test('findSmtDivergence detects inverse bearish SMT on XAUUSD vs DXY', () => {
  const h1 = new Array<number>(40).fill(2650);
  const l1 = new Array<number>(40).fill(2640);
  const h2 = new Array<number>(40).fill(103);
  const l2 = new Array<number>(40).fill(102.5);

  for (let d = -5; d <= 5; d++) {
    // XAUUSD prints Higher High: idx 12 = 2660, idx 26 = 2665
    h1[12 + d] = d === 0 ? 2660 : 2652 - Math.abs(d);
    h1[26 + d] = d === 0 ? 2665 : 2652 - Math.abs(d);
    // Inverse DXY fails to print Lower Low: idx 12 = 101.8, idx 26 = 102.1 (Higher Low!)
    l2[12 + d] = d === 0 ? 101.8 : 102.3;
    l2[26 + d] = d === 0 ? 102.1 : 102.3;
  }

  const smt = findSmtDivergence(series(h1, l1), series(h2, l2), { peer: 'DXY', inverse: true }, M15);
  assert.ok(smt);
  assert.equal(smt.dir, 'bear');
  assert.equal(smt.inverse, true);
  assert.equal(smt.peer, 'DXY');
});

test('findSmtDivergence returns null when correlated swings confirm each other', () => {
  const { h1, l1, h2, l2 } = buildBaselinePair(40);
  for (let d = -5; d <= 5; d++) {
    l1[12 + d] = d === 0 ? 1.09 : 1.095 + Math.abs(d) * 0.001;
    l1[26 + d] = d === 0 ? 1.088 : 1.095 + Math.abs(d) * 0.001;
    // GBPUSD confirms Lower Low (1.287 < 1.290)
    l2[12 + d] = d === 0 ? 1.29 : 1.296;
    l2[26 + d] = d === 0 ? 1.287 : 1.296;
  }
  assert.equal(findSmtDivergence(series(h1, l1), series(h2, l2), { peer: 'GBPUSD', inverse: false }, M15), null);
});


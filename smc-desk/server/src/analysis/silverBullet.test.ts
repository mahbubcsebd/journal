import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Candle } from '../types.js';
import { findFvg, silverBullet } from './silverBullet.js';

const c = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close });

// 2026-01-05 is a Monday in EST (UTC-5), so NY 10:00 ET = 15:00 UTC.
const UTC_15 = Date.UTC(2026, 0, 5, 15, 0, 0) / 1000;
const M5 = 300;
const at = (slot: number, o: number, h: number, l: number, cl: number) => c(UTC_15 + slot * M5, o, h, l, cl);

test('findFvg detects a bullish gap (a.high < c.low)', () => {
  const fvg = findFvg(c(0, 100, 100.5, 99.5, 100.4), c(M5, 100.4, 103, 100.4, 102.9), c(2 * M5, 102.9, 103.2, 101, 103));
  assert.equal(fvg?.dir, 'bull');
  assert.equal(fvg?.gapLow, 100.5);
  assert.equal(fvg?.gapTop, 101);
  assert.equal(fvg?.swingLow, 99.5);
});

test('findFvg detects a bearish gap (a.low > c.high)', () => {
  const fvg = findFvg(c(0, 100, 100.5, 99.5, 99.6), c(M5, 99.6, 99.6, 97, 97.1), c(2 * M5, 97.1, 99, 96.8, 97));
  assert.equal(fvg?.dir, 'bear');
  assert.equal(fvg?.gapLow, 99);
  assert.equal(fvg?.gapTop, 99.5);
  assert.equal(fvg?.swingHigh, 100.5);
});

test('findFvg returns null when candles overlap', () => {
  assert.equal(findFvg(c(0, 100, 101, 99, 100), c(M5, 100, 102, 99, 101), c(2 * M5, 101, 103, 100, 102)), null);
});

test('a bullish Silver Bullet that fills on the retrace and hits target books +2R', () => {
  const candles = [
    at(0, 100, 100.5, 99.5, 100.4), // a
    at(1, 100.4, 103, 100.4, 102.9), // b — displacement up
    at(2, 102.9, 103.2, 101, 103), // c — FVG gap [100.5, 101], CE 100.75
    at(3, 103, 103.1, 100.6, 102), // retrace to CE → fill at 100.75
    at(4, 102, 103.5, 101.8, 103.4), // target 103.25 hit
  ];
  const res = silverBullet(candles, 'M5');
  assert.equal(res.trades.length, 1);
  assert.equal(res.trades[0].dir, 'bull');
  assert.ok(res.trades[0].resultR > 0, `expected a win, got ${res.trades[0].resultR}R`);
});

test('no trade when the FVG never retraces into the gap', () => {
  const candles = [
    at(0, 100, 100.5, 99.5, 100.4),
    at(1, 100.4, 103, 100.4, 102.9),
    at(2, 102.9, 103.2, 101, 103), // FVG, CE 100.75
    at(3, 103, 104, 102, 103.8), // stays above the gap
    at(4, 103.8, 104.5, 103, 104.2),
  ];
  assert.equal(silverBullet(candles, 'M5').trades.length, 0);
});

test('no trade above M15 (the Silver Bullet is a low-timeframe model)', () => {
  const candles = [
    at(0, 100, 100.5, 99.5, 100.4),
    at(1, 100.4, 103, 100.4, 102.9),
    at(2, 102.9, 103.2, 101, 103),
    at(3, 103, 103.1, 100.6, 102),
    at(4, 102, 103.5, 101.8, 103.4),
  ];
  assert.equal(silverBullet(candles, 'H4').trades.length, 0);
});

test('no trade when the FVG forms outside the window', () => {
  // Shift everything back one hour → NY 09:00, before the 10–11 window.
  const shift = -3600;
  const candles = [
    c(UTC_15 + shift, 100, 100.5, 99.5, 100.4),
    c(UTC_15 + shift + M5, 100.4, 103, 100.4, 102.9),
    c(UTC_15 + shift + 2 * M5, 102.9, 103.2, 101, 103),
    c(UTC_15 + shift + 3 * M5, 103, 103.1, 100.6, 102),
    c(UTC_15 + shift + 4 * M5, 102, 103.5, 101.8, 103.4),
  ];
  assert.equal(silverBullet(candles, 'M5').trades.length, 0);
});

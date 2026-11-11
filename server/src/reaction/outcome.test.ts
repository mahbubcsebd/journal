import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Candle } from '../types.js';
import { labelTouch } from './outcome.js';

const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({
  time: i * 3600,
  open,
  high,
  low,
  close,
});
const flat = (i: number, p: number) => bar(i, p, p + 0.1, p - 0.1, p);
const band = { top: 100, bottom: 98 };
const ATR = 2;

/** touch bar then `n` quiet bars inside the horizon */
const quiet = (from: number, n: number) => Array.from({ length: n }, (_, k) => flat(from + k, 100.5));

test('support: price bounces 1 ATR above the near edge -> react', () => {
  const c = [bar(0, 101, 101, 99.5, 100.2), bar(1, 100.2, 103.1, 100, 103), ...quiet(2, 3)];
  const label = labelTouch(c, 0, band, 'support', ATR);
  assert.equal(label?.outcome, 'react');
  assert.equal(label?.barsToReact, 1);
  assert.equal(label?.reactedTwo, false);
  assert.ok(label!.penetration > 0 && label!.penetration < 1);
});

test('support: second tier needs 2 ATR', () => {
  const c = [bar(0, 101, 101, 99.5, 100.2), bar(1, 100.2, 104.5, 100, 104), ...quiet(2, 3)];
  assert.equal(labelTouch(c, 0, band, 'support', ATR)?.reactedTwo, true);
});

test('support: close below far edge minus buffer before any bounce -> fail', () => {
  const c = [bar(0, 101, 101, 99.5, 100), bar(1, 100, 100, 96.8, 97), ...quiet(2, 3)];
  const label = labelTouch(c, 0, band, 'support', ATR);
  assert.equal(label?.outcome, 'fail');
  assert.ok(label!.penetration > 1);
});

test('wick through the far edge that closes back inside is not a fail', () => {
  const c = [bar(0, 101, 101, 99.5, 100), bar(1, 100, 100.5, 97.2, 98.5), bar(2, 98.5, 103.5, 98.4, 103.2), ...quiet(3, 3)];
  assert.equal(labelTouch(c, 0, band, 'support', ATR)?.outcome, 'react');
});

test('same bar reaches the bounce level and closes through -> fail wins', () => {
  const c = [bar(0, 101, 101, 99.5, 100), bar(1, 100, 103.5, 96, 96.5), ...quiet(2, 3)];
  assert.equal(labelTouch(c, 0, band, 'support', ATR)?.outcome, 'fail');
});

test('touch bar itself cannot count as a reaction', () => {
  const c = [bar(0, 101, 104, 99.5, 103), ...quiet(1, 60)];
  assert.equal(labelTouch(c, 0, band, 'support', ATR)?.outcome, 'timeout');
});

test('resistance mirrors support', () => {
  const rband = { top: 110, bottom: 108 };
  const c = [bar(0, 107, 108.5, 107, 108), bar(1, 108, 108, 105.8, 106), ...quiet(2, 3)];
  assert.equal(labelTouch(c, 0, rband, 'resistance', ATR)?.outcome, 'react');
});

test('open outcome near the end of data is not labelled', () => {
  const c = [bar(0, 101, 101, 99.5, 100.2), ...quiet(1, 5)];
  assert.equal(labelTouch(c, 0, band, 'support', ATR), null);
});

test('timeout after a full horizon with no move', () => {
  const c = [bar(0, 101, 101, 99.5, 100.2), ...quiet(1, 60)];
  assert.equal(labelTouch(c, 0, band, 'support', ATR)?.outcome, 'timeout');
});

test('a bounce followed by a later close-through stays a reaction', () => {
  const c = [bar(0, 101, 101, 99.5, 100.2), bar(1, 100.2, 103.2, 100, 103), bar(2, 103, 103, 96, 96.5), ...quiet(3, 3)];
  assert.equal(labelTouch(c, 0, band, 'support', ATR)?.outcome, 'react');
});

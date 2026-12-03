import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIRM_BARS, smcConfirmBacktest, stepWaiting } from './smcConfirmBacktest.js';
import type { Candle, Setup } from './types.js';

const setup: Setup = {
  dir: 'bull',
  obId: 'ob',
  zoneTop: 80,
  zoneBottom: 78,
  entry: 80,
  stop: 77,
  target: 90,
  targetKind: 'FIXED',
  rr: 3.3,
  grade: 'A',
  checks: [],
  tapped: false,
};

/** Twenty falling candles from 100 down to about 81. */
function fall(): Candle[] {
  return Array.from({ length: 20 }, (_, i) => {
    const open = 100 - i;
    return { time: i * 60, open, high: open + 0.2, low: open - 1.2, close: open - 1 };
  });
}

const waiting = { setup, signalTime: 0, index: 0, touchIndex: null };

test('stepWaiting keeps waiting before price reaches the zone', () => {
  const cs = fall();
  const r = stepWaiting(waiting, cs, 15, 1.4);
  assert.equal(r.kind, 'wait');
});

test('stepWaiting confirms on a bullish engulfing inside the zone', () => {
  const cs = fall();
  cs.push({ time: 1200, open: 80, high: 80.2, low: 78.8, close: 79 });
  cs.push({ time: 1260, open: 79, high: 81, low: 78.9, close: 80.6 });
  const r = stepWaiting({ ...waiting, touchIndex: 20 }, cs, 21, 1.4);
  assert.equal(r.kind, 'confirm');
  if (r.kind === 'confirm') assert.equal(r.trigger.kind, 'bullEngulf');
});

test('stepWaiting drops the setup, with no trade, when the SMC stop is hit first', () => {
  const cs = fall();
  cs.push({ time: 1200, open: 80, high: 80.2, low: 76.5, close: 77.5 });
  assert.equal(stepWaiting(waiting, cs, 20, 1.4).kind, 'drop');
});

test('stepWaiting drops the setup when no confirmation comes in time', () => {
  const cs = fall();
  cs.push({ time: 1200, open: 80, high: 80.2, low: 79.5, close: 79.8 });
  assert.equal(stepWaiting({ ...waiting, touchIndex: 20 - CONFIRM_BARS }, cs, 20, 1.4).kind, 'drop');
});

test('smcConfirmBacktest runs all three variants end to end', async () => {
  const candles: Candle[] = Array.from({ length: 400 }, (_, i) => {
    const base = 2000 + 30 * Math.sin(i / 12) + i * 0.05;
    const open = base + Math.sin(i * 1.7) * 2;
    const close = base + Math.cos(i * 1.3) * 2;
    return { time: i * 900, open, high: Math.max(open, close) + 1.5, low: Math.min(open, close) - 1.5, close };
  });
  const r = await smcConfirmBacktest(candles, 'XAUUSD', 'M15');
  for (const v of [r.smcLimit, r.smcZone, r.smcCandle]) {
    for (const t of v.trades) assert.ok(Number.isFinite(t.resultR));
  }
  for (const t of r.smcZone.trades) assert.ok(t.entryTime > t.signalTime);
});

function wave(n: number, sec: number): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const base = 2000 + 30 * Math.sin(i / 12) + i * 0.05;
    const open = base + Math.sin(i * 1.7) * 2;
    const close = base + Math.cos(i * 1.3) * 2;
    return { time: i * sec, open, high: Math.max(open, close) + 1.5, low: Math.min(open, close) - 1.5, close };
  });
}

test('smcAligned is left out without H1 candles or off M15', async () => {
  const m15 = wave(300, 900);
  assert.equal((await smcConfirmBacktest(m15, 'XAUUSD', 'M15', { htfCandles: wave(200, 14400) })).smcAligned, undefined);
  assert.equal((await smcConfirmBacktest(wave(300, 3600), 'XAUUSD', 'H1', { htfCandles: wave(200, 14400), midCandles: wave(200, 3600) })).smcAligned, undefined);
});

test('smcAligned takes a subset of the smcLimit setups', async () => {
  const r = await smcConfirmBacktest(wave(400, 900), 'XAUUSD', 'M15', { htfCandles: wave(200, 14400), midCandles: wave(300, 3600) });
  assert.ok(r.smcAligned);
  assert.ok(r.smcAligned.trades.length <= r.smcLimit.trades.length);
  for (const t of r.smcAligned.trades) assert.ok(Number.isFinite(t.resultR));
});

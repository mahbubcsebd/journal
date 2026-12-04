import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candle } from './types.js';
import { filterHtfUpTo, MIN_WALK_FORWARD_BARS, runWalkForward } from './walkForward.js';

function makeSeries(count: number, tfSec: number, start = 1_700_000_000): Candle[] {
  const out: Candle[] = [];
  let price = 2500;
  for (let i = 0; i < count; i++) {
    const leg = i % 24;
    const up = leg < 14;
    const open = price;
    const close = up ? price + 4 : price - 3;
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    out.push({
      time: start + i * tfSec,
      open,
      high: bodyHi + (up ? 2.5 : 1),
      low: bodyLo - (up ? 1 : 2.5),
      close,
    });
    price = close;
  }
  return out;
}

test('filterHtfUpTo keeps only HTF bars whose close is at or before cutoff', () => {
  const start = 1_700_000_000;
  const h4 = makeSeries(5, 14400, start);
  // Bar 0 closes at start+14400, bar 1 closes at start+28800, bar 2 opens at start+28800 closes at start+43200
  const beforeBar2Closes = filterHtfUpTo(h4, 'H4', start + 28800 + 900);
  assert.equal(beforeBar2Closes?.length, 2);
});

test('runWalkForward splits 70/30 with zero look-ahead leakage from out-of-sample future', async () => {
  const total = 360;
  const split = Math.floor(total * 0.7);
  const start = 1_700_000_000;
  const candles = makeSeries(total, 900, start);
  const htfCandles = makeSeries(90, 14400, start - 65 * 14400);

  const baseline = await runWalkForward(candles, 'XAUUSD', 'M15', 2, { htfCandles });
  assert.ok(baseline.report);
  assert.equal(baseline.report.inSample.candles, split);
  assert.equal(baseline.report.outOfSample.candles, total - split);
  assert.equal(baseline.report.inSample.to < baseline.report.outOfSample.from, true);

  for (const tr of baseline.oosTrades) {
    assert.equal(tr.signalTime >= baseline.report.splitTime, true);
    assert.equal(tr.entryTime >= baseline.report.splitTime, true);
  }

  // Corrupt ALL future 30% LTF and HTF candles after split boundary.
  const corruptedLtf = candles.map((c, idx) =>
    idx >= split ? { ...c, open: c.open + 5000, high: c.high + 5000, low: c.low - 4000, close: c.close + 4500 } : c,
  );
  const splitClose = candles[split - 1].time + 900;
  const corruptedHtf = htfCandles.map((h) =>
    h.time + 14400 > splitClose ? { ...h, high: h.high + 5000, low: h.low - 4000, close: h.close + 3000 } : h,
  );

  const poisoned = await runWalkForward(corruptedLtf, 'XAUUSD', 'M15', 2, { htfCandles: corruptedHtf });
  assert.ok(poisoned.report);

  // Proof of zero leakage: future corruption changes ZERO numbers in 70% in-sample stats or tuned weights.
  assert.deepEqual(poisoned.report.inSample, baseline.report.inSample);
  assert.deepEqual(poisoned.report.tunedWeights, baseline.report.tunedWeights);

  // Short datasets skip walk-forward gracefully.
  const shortRun = await runWalkForward(candles.slice(0, MIN_WALK_FORWARD_BARS - 1), 'XAUUSD', 'M15', 2);
  assert.equal(shortRun.report, undefined);
});


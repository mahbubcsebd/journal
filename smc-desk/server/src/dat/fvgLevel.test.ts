import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candle, FVG } from '../types.js';
import { findFvgLevelSetup, FVG_LEVEL_MIN_RR } from './fvgLevel.js';
import { createKeyLevelTracker, fxDayOf, fxWeekOf } from './keyLevels.js';

const gap = (over: Partial<FVG> = {}): FVG => ({ id: 'g1', dir: 'bull', top: 101, bottom: 100, time: 0, mitigated: false, ...over });

test('bull FVG with a key level inside gives a limit at the top edge and at least 1:3', () => {
  const s = findFvgLevelSetup({ dir: 'bull', fvgs: [gap()], levels: [{ kind: 'PDH', price: 100.5 }], targets: [], price: 103, atr: 2 });
  assert.ok(s);
  assert.equal(s.entry, 101);
  assert.equal(s.stop, 100 - 0.2);
  assert.ok(s.rr >= FVG_LEVEL_MIN_RR - 1e-9);
  assert.equal(s.level.kind, 'PDH');
});

test('target is the nearest key level at least 1:3 away', () => {
  const s = findFvgLevelSetup({ dir: 'bull', fvgs: [gap()], levels: [{ kind: 'PDH', price: 100.5 }], targets: [102, 105, 110], price: 103, atr: 2 });
  assert.equal(s?.target, 105);
});

test('no setup without a level in the gap, against the trend, or once touched', () => {
  const base = { levels: [{ kind: 'PDL' as const, price: 100.5 }], targets: [], price: 103, atr: 2 };
  assert.equal(findFvgLevelSetup({ ...base, dir: 'bull', fvgs: [gap()], levels: [{ kind: 'PDL', price: 95 }] }), null);
  assert.equal(findFvgLevelSetup({ ...base, dir: 'bear', fvgs: [gap()] }), null);
  assert.equal(findFvgLevelSetup({ ...base, dir: 'bull', fvgs: [gap({ mitigated: true })] }), null);
});

test('bear setup sells at the bottom edge with the stop above gap and level', () => {
  const s = findFvgLevelSetup({ dir: 'bear', fvgs: [gap({ dir: 'bear' })], levels: [{ kind: 'LDN_L', price: 101.2 }], targets: [], price: 98, atr: 2 });
  assert.equal(s?.entry, 100);
  assert.equal(s?.stop, 101.2 + 0.2);
});

test('forex day rolls at 17:00 New York, week on Sunday 17:00 NY', () => {
  // Winter: 17:00 NY = 22:00 UTC.
  const before = Date.UTC(2026, 11, 2, 21, 45) / 1000;
  const after = Date.UTC(2026, 11, 2, 22, 0) / 1000;
  assert.equal(fxDayOf(after) - fxDayOf(before), 1);
  const fri = Date.UTC(2026, 11, 4, 21, 45) / 1000;
  const sun = Date.UTC(2026, 11, 6, 22, 0) / 1000;
  assert.equal(fxWeekOf(sun) - fxWeekOf(fri), 1);
  assert.equal(fxWeekOf(Date.UTC(2026, 11, 2, 12) / 1000), fxWeekOf(fri));
});

test('tracker gives previous day high/low and finished session levels', () => {
  const start = Date.UTC(2026, 11, 1, 0) / 1000;
  const candles: Candle[] = Array.from({ length: 48 * 4 }, (_, i) => {
    const p = 100 + (i % 10);
    return { time: start + i * 900, open: p, high: p + 1, low: p - 1, close: p };
  });
  const at = createKeyLevelTracker(candles);
  const levels = at(candles.length - 1);
  const kinds = new Set(levels.map((l) => l.kind));
  for (const k of ['PDH', 'PDL', 'TKY_H', 'LDN_L', 'NY_H'] as const) assert.ok(kinds.has(k), k);
  assert.equal(levels.find((l) => l.kind === 'PDH')?.price, 110);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze } from '../analysis/engine.js';
import type { Analysis, FVG, OrderBlock, ReactionModel } from '../types.js';
import { buildBrief } from './live.js';
import { fitModel } from './model.js';
import { MODEL_VERSION } from './rules.js';
import { makeCandles, touch } from './testData.js';
import { replayTouches } from './touches.js';
import { validateModel } from './validate.js';

const META = { symbol: 'XAUUSD', tf: 'M15' as const, from: 0, to: 1, version: MODEL_VERSION, builtAt: 1 };

function modelFrom(touches: ReturnType<typeof touch>[]): ReactionModel {
  return { ...fitModel(touches, META), validation: validateModel(touches, 'M15') };
}

test('brief from a real replay: sides, order and limits hold', async () => {
  const candles = makeCandles(1400);
  const touches = await replayTouches(candles, 'XAUUSD', 'M15');
  const model = modelFrom(touches);
  const closed = candles.slice(0, -1);
  const a = analyze(closed, { symbol: 'XAUUSD', tf: 'M15' });
  const brief = buildBrief(a, model, closed);
  assert.ok(brief);
  assert.ok(brief.above.length <= 3 && brief.below.length <= 3);
  assert.ok(brief.above.length + brief.below.length > 0);
  for (const z of brief.above) assert.ok(z.bottom > brief.price && z.side === 'resistance');
  for (const z of brief.below) assert.ok(z.top < brief.price && z.side === 'support');
  for (const side of [brief.above, brief.below]) {
    side.forEach((z, i) => {
      if (i > 0) assert.ok(z.distanceAtr >= side[i - 1].distanceAtr);
      assert.ok(z.distanceAtr > 0);
      if (z.probability !== null) assert.ok(z.probability > 0 && z.probability < 1 && z.n >= 30);
      else assert.equal(z.basis, 'none');
    });
  }
  assert.equal(brief.touches, model.touches);
});

const ob = (id: string, top: number, bottom: number): OrderBlock => ({
  id,
  dir: 'bull',
  top,
  bottom,
  time: 1,
  createdTime: 2,
  origin: 'BOS',
  mitigated: false,
  factors: { displacement: true, fvg: true, sweep: false, goodLocation: true, fresh: true },
  score: 4,
});
const fvg = (id: string, top: number, bottom: number): FVG => ({ id, dir: 'bull', top, bottom, time: 1, mitigated: false });

function blank(a: Analysis, over: Partial<Analysis>): Analysis {
  return { ...a, orderBlocks: [], fvgs: [], breakers: [], liquidity: [], levels: [], ote: null, asia: null, range: null, htfTrend: null, ...over };
}

test('nearby zones merge into one cluster led by the strongest member', () => {
  const sample = [
    ...Array.from({ length: 80 }, (_, i) => touch({ react: i % 10 < 8, kind: 'OB' }, i)),
    ...Array.from({ length: 80 }, (_, i) => touch({ react: i % 10 < 4, kind: 'FVG', group: 'fvg' }, i)),
  ];
  const model = modelFrom(sample);
  const closed = makeCandles(300);
  const base = analyze(closed, { symbol: 'XAUUSD', tf: 'M15' });
  const price = base.lastClose;
  const atr = base.atr;
  const a = blank(base, {
    orderBlocks: [ob('ob1', price - 2 * atr, price - 2.6 * atr)],
    fvgs: [fvg('fvg1', price - 2.7 * atr, price - 3 * atr), fvg('fvg2', price - 6 * atr, price - 6.5 * atr)],
  });
  const brief = buildBrief(a, model, closed);
  assert.ok(brief);
  assert.equal(brief.below.length, 2);
  const near = brief.below[0];
  assert.equal(near.members, 2);
  assert.deepEqual(new Set(near.kinds), new Set(['OB', 'FVG']));
  assert.ok(near.probability! > 0.6, 'cluster takes the order block rate, the stronger member');
  assert.equal(brief.below[1].members, 1);
  assert.ok(brief.below[1].probability! < 0.55);
  assert.equal(brief.above.length, 0);
});

test('a chain of close zones does not grow into one huge cluster', () => {
  const model = modelFrom(Array.from({ length: 80 }, (_, i) => touch({ react: i % 2 === 0 }, i)));
  const closed = makeCandles(300);
  const base = analyze(closed, { symbol: 'XAUUSD', tf: 'M15' });
  const { lastClose: price, atr } = base;
  const chain = Array.from({ length: 12 }, (_, i) => ob(`c${i}`, price - (1 + i * 0.5) * atr, price - (1.4 + i * 0.5) * atr));
  const brief = buildBrief(blank(base, { orderBlocks: chain }), model, closed);
  assert.ok(brief);
  for (const z of brief.below) assert.ok(z.top - z.bottom <= 2.01 * atr, `cluster ${z.id} is ${(z.top - z.bottom) / atr} ATR tall`);
  assert.ok(brief.below.length > 1);
});

test('zone containing price is skipped and far zones are dropped', () => {
  const model = modelFrom(Array.from({ length: 80 }, (_, i) => touch({ react: i % 2 === 0 }, i)));
  const closed = makeCandles(300);
  const base = analyze(closed, { symbol: 'XAUUSD', tf: 'M15' });
  const { lastClose: price, atr } = base;
  const a = blank(base, {
    orderBlocks: [ob('inside', price + atr, price - atr), ob('far', price - 20 * atr, price - 21 * atr)],
  });
  const brief = buildBrief(a, model, closed);
  assert.ok(brief);
  assert.equal(brief.below.length + brief.above.length, 0);
});

test('thin history shows no percentage and no lift adjustment', () => {
  const model = modelFrom(Array.from({ length: 10 }, (_, i) => touch({ react: i % 2 === 0 }, i)));
  const closed = makeCandles(300);
  const base = analyze(closed, { symbol: 'XAUUSD', tf: 'M15' });
  const a = blank(base, { orderBlocks: [ob('o', base.lastClose - base.atr, base.lastClose - 1.5 * base.atr)] });
  const brief = buildBrief(a, model, closed);
  assert.ok(brief);
  assert.equal(brief.below[0].probability, null);
  assert.equal(brief.below[0].adjusted, false);
  assert.equal(brief.validated, false);
});

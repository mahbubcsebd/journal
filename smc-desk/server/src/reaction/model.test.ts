import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ZoneTouch } from '../types.js';
import { buildCell, cellFor, fitModel, scoreTouch, shrink, wilson } from './model.js';
import { lcg, touch } from './testData.js';
import { calibrationBins, validateModel } from './validate.js';

const META = { symbol: 'XAUUSD', tf: 'M15' as const, from: 0, to: 1, version: 1, builtAt: 0 };

test('wilson interval brackets the raw rate and narrows with n', () => {
  const [lo, hi] = wilson(6, 10);
  assert.ok(lo < 0.6 && hi > 0.6);
  const [lo2, hi2] = wilson(600, 1000);
  assert.ok(hi2 - lo2 < hi - lo);
  assert.deepEqual(wilson(0, 0), [0, 1]);
});

test('shrinkage pulls a tiny sample toward its parent', () => {
  assert.ok(Math.abs(shrink(3, 3, 0.4) - 0.4) < 0.5 * (1 - 0.4));
  assert.ok(shrink(3, 3, 0.4) < 1);
  assert.ok(Math.abs(shrink(600, 1000, 0.4) - 0.6) < 0.01);
});

test('buildCell counts reactions, medians and sweeps', () => {
  const cell = buildCell([touch({ react: true }), touch({ react: true, sweepReverse: true }), touch({ react: false })], null);
  assert.equal(cell.n, 3);
  assert.equal(cell.reactions, 2);
  assert.equal(cell.sweepReverse, 1);
  assert.equal(cell.runMedian, 2);
  assert.ok(Math.abs(cell.rate - 2 / 3) < 1e-9);
});

test('a predictive feature earns a positive lift, a useless one stays near zero', () => {
  const rand = lcg(11);
  const sample: ZoneTouch[] = [];
  for (let i = 0; i < 1200; i++) {
    const withTrend = rand() < 0.5;
    const react = rand() < (withTrend ? 0.7 : 0.4);
    const london = rand() < 0.5;
    sample.push(touch({ react, features: { htf: withTrend ? 'with' : 'against', session: london ? 'london' : 'newyork' } }, i));
  }
  const model = fitModel(sample, META);
  assert.ok(model.lifts['htf:with'] > 0.1);
  assert.ok(model.lifts['htf:against'] < -0.1);
  assert.ok(Math.abs(model.lifts['session:london']) < 0.1);
  const withP = scoreTouch(model, touch({ features: { htf: 'with' } }), true);
  const againstP = scoreTouch(model, touch({ features: { htf: 'against' } }), true);
  assert.ok(withP > againstP);
  assert.equal(scoreTouch(model, touch({ features: { htf: 'with' } }), false), scoreTouch(model, touch({ features: { htf: 'against' } }), false));
});

test('a feature that only tags a strong kind earns no lift', () => {
  const sample: ZoneTouch[] = [];
  for (let i = 0; i < 400; i++) {
    sample.push(touch({ react: i % 10 < 8, kind: 'OB', features: { obScore: 'high' } }, i));
    sample.push(touch({ react: i % 10 < 4, kind: 'FVG', group: 'fvg' }, i));
  }
  const model = fitModel(sample, META);
  assert.ok(Math.abs(model.lifts['obScore:high']) < 0.05);
});

test('cellFor falls back from kind to group, then to nothing', () => {
  const sample: ZoneTouch[] = [];
  for (let i = 0; i < 60; i++) sample.push(touch({ react: i % 2 === 0, kind: 'OB' }, i));
  for (let i = 0; i < 5; i++) sample.push(touch({ react: true, kind: 'FVG', group: 'fvg' }, i));
  const model = fitModel(sample, META);
  assert.equal(cellFor(model, 'OB', 'ob', 'support').basis, 'kind');
  assert.equal(cellFor(model, 'FVG', 'fvg', 'support').basis, 'none');
  assert.equal(cellFor(model, 'OB', 'ob', 'resistance').basis, 'none');
  const grouped = fitModel(
    [...sample, ...Array.from({ length: 40 }, (_, i) => touch({ react: false, kind: `X${i % 8}`, group: 'ob' }, i))],
    META,
  );
  assert.equal(cellFor(grouped, 'X1', 'ob', 'support').basis, 'group');
});

test('validation: a real effect passes out of sample', () => {
  const rand = lcg(3);
  const sample: ZoneTouch[] = [];
  for (let i = 0; i < 1500; i++) {
    const withTrend = rand() < 0.5;
    sample.push(touch({ react: rand() < (withTrend ? 0.75 : 0.3), features: { htf: withTrend ? 'with' : 'against' } }, i));
  }
  const v = validateModel(sample, 'M15');
  assert.equal(v.validated, true);
  assert.ok(v.brierModel! < v.brierBase!);
  assert.ok(v.bins.length > 0);
});

test('validation: pure noise is not validated', () => {
  const rand = lcg(9);
  const sample: ZoneTouch[] = [];
  for (let i = 0; i < 1500; i++) {
    const withTrend = rand() < 0.5;
    sample.push(touch({ react: rand() < 0.5, features: { htf: withTrend ? 'with' : 'against', location: rand() < 0.5 ? 'discount' : 'premium' } }, i));
  }
  assert.equal(validateModel(sample, 'M15').validated, false);
});

test('validation: too few events -> not validated, no scores', () => {
  const v = validateModel(Array.from({ length: 40 }, (_, i) => touch({ react: i % 2 === 0 }, i)), 'M15');
  assert.equal(v.validated, false);
  assert.equal(v.brierModel, null);
});

test('validation uses time order: the test slice is the latest events', () => {
  const early = Array.from({ length: 400 }, (_, i) => touch({ react: true }, i));
  const late = Array.from({ length: 200 }, (_, i) => touch({ react: false }, 1000 + i));
  const v = validateModel([...late, ...early], 'M15');
  assert.equal(v.trainTouches, 420);
  assert.equal(v.testTouches, 180);
});

test('calibration bins hold predicted and realised rates', () => {
  const bins = calibrationBins([0.1, 0.15, 0.9, 0.95], [0, 0, 1, 1]);
  assert.equal(bins.length, 2);
  assert.equal(bins[0].realised, 0);
  assert.equal(bins[1].realised, 1);
});

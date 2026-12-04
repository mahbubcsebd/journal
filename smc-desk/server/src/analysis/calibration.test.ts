import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../backtest.js';
import type { BacktestStats, BacktestTrade, CheckBreakdown, CheckKey, SetupCheck } from '../types.js';
import { CHECK_KEYS } from '../types.js';
import { calibrateWeights, DEFAULT_CHECK_WEIGHTS, regradeByCalibration, scoreChecks } from './calibration.js';

function makeStats(trades: number, winRate: number, avgR: number): BacktestStats {
  const wins = Math.round(trades * winRate);
  const losses = trades - wins;
  return {
    trades,
    wins,
    losses,
    winRate,
    totalR: trades * avgR,
    avgR,
    expectancy: avgR,
    avgWinR: 2,
    avgLossR: 1,
    profitFactor: 1,
    maxDrawdownR: 1,
    cancelled: 0,
  };
}

function makeBreakdown(overrides: Partial<Record<CheckKey, CheckBreakdown>> = {}): Record<CheckKey, CheckBreakdown> {
  const empty = makeStats(0, 0, 0);
  const base = Object.fromEntries(CHECK_KEYS.map((k) => [k, { passed: empty, failed: empty }])) as Record<
    CheckKey,
    CheckBreakdown
  >;
  return { ...base, ...overrides };
}

test('scoreChecks equals simple pass ratio by default and shifts grade when weighted', () => {
  const checks: SetupCheck[] = [
    { key: 'structure', ok: true },
    { key: 'htf', ok: true },
    { key: 'location', ok: true },
    { key: 'displacement', ok: true },
    { key: 'fvg', ok: false },
    { key: 'sweep', ok: false },
  ];

  // Equal weights: 4 / 6 = 0.667 -> grade B
  const uniform = scoreChecks(checks);
  assert.equal(uniform.grade, 'B');

  // Experimental rule (nyo) starts at weight 0 so failing/passing it does not alter Grade B yet
  assert.equal(DEFAULT_CHECK_WEIGHTS.nyo, 0);
  const withNyoFail = scoreChecks([...checks, { key: 'nyo', ok: false }]);
  assert.equal(withNyoFail.grade, 'B');
  assert.equal(withNyoFail.maxScore, uniform.maxScore);

  // Heavily downweight weak missing checks -> boosted ratio >= 0.85 -> grade A
  const tilted = scoreChecks(checks, { fvg: 0.25, sweep: 0.25, htf: 2 });
  assert.equal(tilted.grade, 'A');
});

test('calibrateWeights increases weight on high-lift rules and shrinks small samples', () => {
  const byCheck = makeBreakdown({
    sweep: {
      passed: makeStats(24, 0.65, 0.75),
      failed: makeStats(24, 0.25, -0.35),
    },
    judas: {
      passed: makeStats(16, 0.2, -0.5),
      failed: makeStats(16, 0.6, 0.4),
    },
    fresh: {
      passed: makeStats(1, 1, 2),
      failed: makeStats(1, 0, -1),
    },
  });

  const { weights, rows } = calibrateWeights(byCheck);
  assert.equal(weights.sweep > 1.5, true);
  assert.equal(weights.judas < 0.75, true);
  // 1 passed vs 1 failed gets shrunk heavily toward 1.0 by PRIOR_SAMPLES=8
  assert.equal(Math.abs(weights.fresh - 1) < 0.45, true);
  assert.equal(weights.structure, DEFAULT_CHECK_WEIGHTS.structure);
  assert.equal(rows.find((r) => r.key === 'sweep')?.liftR, 1.1);
});

test('regradeByCalibration re-classifies trades deterministically without mutating inputs', () => {
  const trades: BacktestTrade[] = [
    {
      dir: 'bull',
      grade: 'C',
      entry: 100,
      stop: 90,
      target: 120,
      rr: 2,
      signalTime: 1,
      entryTime: 2,
      exitTime: 3,
      resultR: 2,
      checks: [
        { key: 'structure', ok: true },
        { key: 'sweep', ok: true },
        { key: 'fvg', ok: false },
        { key: 'fresh', ok: false },
      ],
    },
  ];

  const weights = { ...DEFAULT_CHECK_WEIGHTS, structure: 2.5, sweep: 2.5, fvg: 0.25, fresh: 0.25 };
  const calibrated = regradeByCalibration(trades, weights, summarize);

  assert.equal(trades[0]?.grade, 'C');
  assert.equal(calibrated.A.trades, 1);
  assert.equal(calibrated.C.trades, 0);
});

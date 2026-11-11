import type { CalibrationBin, ReactionValidation, TF, ZoneTouch } from '../types.js';
import { fitModel, scoreTouch } from './model.js';
import { REACTION_RULES as R } from './rules.js';

const BIN_COUNT = 5;
/** Training events needed before lifts are even fitted for the test. */
const MIN_TRAIN_TOUCHES = 100;

const brier = (preds: readonly number[], hits: readonly number[]) =>
  preds.reduce((sum, p, i) => sum + (p - hits[i]) ** 2, 0) / preds.length;

/** Mean paired gain of the model over the base rate, in standard errors. */
export function gainZScore(base: readonly number[], full: readonly number[], hits: readonly number[]): number {
  const diffs = base.map((p, i) => (p - hits[i]) ** 2 - (full[i] - hits[i]) ** 2);
  const n = diffs.length;
  const mean = diffs.reduce((s, d) => s + d, 0) / n;
  const variance = diffs.reduce((s, d) => s + (d - mean) ** 2, 0) / Math.max(1, n - 1);
  const se = Math.sqrt(variance / n);
  return se > 0 ? mean / se : mean > 0 ? Infinity : 0;
}

export function calibrationBins(preds: readonly number[], hits: readonly number[]): CalibrationBin[] {
  const bins: CalibrationBin[] = [];
  for (let b = 0; b < BIN_COUNT; b++) {
    const lo = b / BIN_COUNT;
    const hi = (b + 1) / BIN_COUNT;
    const idx = preds.map((p, i) => i).filter((i) => preds[i] >= lo && (preds[i] < hi || (b === BIN_COUNT - 1 && preds[i] <= hi)));
    if (idx.length === 0) continue;
    bins.push({
      lo,
      hi,
      n: idx.length,
      predicted: idx.reduce((s, i) => s + preds[i], 0) / idx.length,
      realised: idx.reduce((s, i) => s + hits[i], 0) / idx.length,
    });
  }
  return bins;
}

/**
 * Fit on the earliest events, score the latest. The lifts count as useful only when
 * they beat the plain per-kind rate out of sample.
 */
export function validateModel(touches: readonly ZoneTouch[], tf: TF, symbol = ''): ReactionValidation {
  const ordered = [...touches].sort((a, b) => a.time - b.time);
  const split = Math.floor(ordered.length * (1 - R.testShare));
  const train = ordered.slice(0, split);
  const test = ordered.slice(split);
  const empty: ReactionValidation = {
    trainTouches: train.length,
    testTouches: test.length,
    brierBase: null,
    brierModel: null,
    validated: false,
    bins: [],
  };
  if (train.length < MIN_TRAIN_TOUCHES || test.length < R.minTestTouches) return empty;

  const fitted = fitModel(train, { symbol, tf, from: train[0].time, to: train[train.length - 1].time, version: 0, builtAt: 0 });
  const hits = test.map((t) => (t.outcome === 'react' ? 1 : 0));
  const base = test.map((t) => scoreTouch(fitted, t, false));
  const full = test.map((t) => scoreTouch(fitted, t, true));
  const brierBase = brier(base, hits);
  const brierModel = brier(full, hits);
  return {
    ...empty,
    brierBase,
    brierModel,
    validated: brierBase - brierModel >= R.minBrierGain && gainZScore(base, full, hits) >= R.minGainZ,
    bins: calibrationBins(full, hits),
  };
}

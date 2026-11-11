import type {
  BacktestStats,
  BacktestTrade,
  CalibrationRow,
  CheckBreakdown,
  CheckKey,
  CheckWeights,
  Grade,
  SetupCheck,
} from '../types.js';
import { CHECK_KEYS } from '../types.js';

/** Shrinkage sample size so noisy tiny samples stay close to neutral 1.0 weight. */
const PRIOR_SAMPLES = 8;
const MIN_WEIGHT = 0.25;
const MAX_WEIGHT = 2.5;

/** New Phase 3 rules remain 0-weighted in default grading until calibrated from backtest contrast. */
export const EXPERIMENTAL_CHECK_KEYS: ReadonlySet<CheckKey> = new Set(['nyo', 'inducement', 'smt']);

export const DEFAULT_CHECK_WEIGHTS: CheckWeights = Object.fromEntries(
  CHECK_KEYS.map((k) => [k, EXPERIMENTAL_CHECK_KEYS.has(k) ? 0 : 1]),
) as CheckWeights;

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10000) / 10000;
const clamp = (lo: number, hi: number, v: number) => Math.min(hi, Math.max(lo, v));

/** Score a checklist using calibrated weights (defaults to equal 1.0 core weights, 0 experimental). */
export function scoreChecks(
  checks: readonly SetupCheck[],
  weights?: Partial<CheckWeights>,
): { score: number; maxScore: number; ratio: number; grade: Grade } {
  let score = 0;
  let maxScore = 0;
  for (const c of checks) {
    const w = weights?.[c.key] ?? DEFAULT_CHECK_WEIGHTS[c.key];
    maxScore += w;
    if (c.ok) score += w;
  }
  const ratio = maxScore > 0 ? score / maxScore : 0;
  const grade: Grade = ratio >= 0.85 ? 'A' : ratio >= 0.6 ? 'B' : 'C';
  return { score: round2(score), maxScore: round2(maxScore), ratio, grade };
}

/**
 * Derive empirical checklist weights from pass-vs-fail Avg R & win-rate lift,
 * shrinking small samples toward 1.0 so one lucky trade never overfits weights.
 */
export function calibrateWeights(byCheck: Record<CheckKey, CheckBreakdown>): {
  weights: CheckWeights;
  rows: CalibrationRow[];
} {
  const weights = { ...DEFAULT_CHECK_WEIGHTS };
  const rows: CalibrationRow[] = CHECK_KEYS.map((key) => {
    const p = byCheck[key].passed;
    const f = byCheck[key].failed;
    const hasContrast = p.trades > 0 && f.trades > 0;
    const rawLift = hasContrast ? p.avgR - f.avgR : 0;
    const winLift = hasContrast ? p.winRate - f.winRate : 0;
    const minSample = Math.min(p.trades, f.trades);
    const confidence = hasContrast ? minSample / (minSample + PRIOR_SAMPLES) : 0;
    const weight = hasContrast
      ? clamp(MIN_WEIGHT, MAX_WEIGHT, round2(1 + confidence * (rawLift + 0.5 * winLift)))
      : DEFAULT_CHECK_WEIGHTS[key];
    weights[key] = weight;
    return {
      key,
      passedTrades: p.trades,
      passedWinRate: round4(p.winRate),
      passedAvgR: p.avgR,
      failedTrades: f.trades,
      failedWinRate: round4(f.winRate),
      failedAvgR: f.avgR,
      liftR: round4(rawLift),
      weight,
    };
  });
  return { weights, rows };
}

/** Re-summarize trades after re-grading each trade with calibrated weights. */
export function regradeByCalibration(
  trades: readonly BacktestTrade[],
  weights: Partial<CheckWeights>,
  summarizeFn: (subset: readonly BacktestTrade[], cancelled: number) => BacktestStats,
): Record<Grade, BacktestStats> {
  const grades: Grade[] = ['A', 'B', 'C'];
  const tagged = trades.map((t) => ({
    trade: t,
    grade: t.checks?.length ? scoreChecks(t.checks, weights).grade : t.grade,
  }));
  return Object.fromEntries(
    grades.map((g) => [g, summarizeFn(tagged.filter((x) => x.grade === g).map((x) => x.trade), 0)]),
  ) as Record<Grade, BacktestStats>;
}

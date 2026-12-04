import { backtest, type BacktestOptions } from './backtest.js';
import type { BacktestResult, Candle, TF, WalkForwardReport } from './types.js';
import { HTF, TF_SECONDS } from './types.js';

export const WALK_FORWARD_SPLIT = 0.7;
export const MIN_WALK_FORWARD_BARS = 240;

/** Restrict HTF candles strictly to bars that closed at or before `cutoffTime`. */
export function filterHtfUpTo(
  htfCandles: readonly Candle[] | undefined,
  htf: TF | null,
  cutoffTime: number,
): Candle[] | undefined {
  if (!htf || !htfCandles || htfCandles.length === 0) return undefined;
  const sec = TF_SECONDS[htf];
  return htfCandles.filter((c) => c.time + sec <= cutoffTime);
}

/**
 * Split candles 70% in-sample / 30% out-of-sample with strict zero look-ahead:
 * the in-sample slice calibrates weights on the first 70% alone, and the final
 * 30% evaluates forward performance using those in-sample tuned weights.
 */
export async function runWalkForward(
  candles: readonly Candle[],
  symbol: string,
  tf: TF,
  digits: number,
  options: Omit<BacktestOptions, 'checkWeights' | 'startIndex'> = {},
): Promise<{ report?: WalkForwardReport; oosTrades: BacktestResult['trades'] }> {
  const n = candles.length;
  if (n < MIN_WALK_FORWARD_BARS) return { oosTrades: [] };

  const splitIndex = Math.floor(n * WALK_FORWARD_SPLIT);
  const inSampleCandles = candles.slice(0, splitIndex);
  const splitCloseTime = inSampleCandles[inSampleCandles.length - 1].time + TF_SECONDS[tf];
  const inSampleHtf = filterHtfUpTo(options.htfCandles, HTF[tf], splitCloseTime);
  const inSamplePeer = filterHtfUpTo(options.peerCandles, tf, splitCloseTime);

  const inSample = await backtest(inSampleCandles, symbol, tf, digits, {
    config: options.config,
    htfCandles: inSampleHtf,
    peerCandles: inSamplePeer,
  });

  const tunedWeights = inSample.weights;
  const outOfSample = await backtest(candles, symbol, tf, digits, {
    config: options.config,
    htfCandles: options.htfCandles,
    peerCandles: options.peerCandles,
    checkWeights: tunedWeights,
    startIndex: splitIndex,
  });

  return {
    oosTrades: outOfSample.trades,
    report: {
      splitRatio: WALK_FORWARD_SPLIT,
      splitTime: candles[splitIndex].time,
      tunedWeights,
      inSample: {
        candles: splitIndex,
        from: inSampleCandles[0].time,
        to: inSampleCandles[splitIndex - 1].time,
        stats: inSample.stats,
        byGrade: inSample.byCalibratedGrade,
      },
      outOfSample: {
        candles: n - splitIndex,
        from: candles[splitIndex].time,
        to: candles[n - 1].time,
        stats: outOfSample.stats,
        byGrade: outOfSample.byGrade,
      },
    },
  };
}

/** Run full-sample backtest plus 70/30 walk-forward validation when history allows. */
export async function backtestWithWalkForward(
  candles: readonly Candle[],
  symbol: string,
  tf: TF,
  digits: number,
  options: Omit<BacktestOptions, 'checkWeights' | 'startIndex'> = {},
): Promise<BacktestResult> {
  const full = await backtest(candles, symbol, tf, digits, options);
  const wf = await runWalkForward(candles, symbol, tf, digits, options);
  return wf.report ? { ...full, walkForward: wf.report } : full;
}

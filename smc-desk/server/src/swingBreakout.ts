import { DEFAULT_BACKTEST_CONFIG, stepOpenTrade, type OpenTradeState } from './backtest.js';
import type { PatternContext } from './dat/dat.js';
import { openAtMarket, variantResult } from './datBacktest.js';
import type { BacktestConfig, Candle, DatBacktestTrade, DatVariantResult, TF } from './types.js';
import { TF_SECONDS } from './types.js';

/**
 * Donchian channel breakout — the canonical swing / trend-following edge (the
 * Turtle rule): go long when a candle closes above the highest high of the prior
 * `lookback` bars, short when it closes below the lowest low. Enter at the next
 * open, stop at the middle of the channel (or the opposite band), target a fixed
 * R multiple. One position at a time. This is the swing-timeframe (H4 and up)
 * counterpart to the intraday session breakout, and like it fits no parameters
 * beyond the lookback, so the recent 30% is a clean out-of-sample test.
 *
 * Breakouts are the only strategy family that showed a real edge in this app's
 * own tests, so this asks the honest question for swing: does a higher-timeframe
 * breakout survive on real data, across symbols and across the out-of-sample
 * window — or is there simply no proven swing edge here?
 */

const RECENT_SPLIT = 0.7;
/** Swing only: H4 and above. Lower timeframes are the session-breakout's job. */
const MIN_TF_SEC = TF_SECONDS.H4;

export interface SwingOptions {
  /** Donchian channel length in bars (the prior N closed candles). */
  lookback?: number;
  /** reward:risk target multiple (default 2). */
  targetR?: number;
  /** stop at the channel middle (default) or the opposite band. */
  stopMode?: 'mid' | 'opp';
  /** close at market after this many bars if neither stop nor target is hit (0 = never). */
  maxHoldBars?: number;
  config?: Partial<BacktestConfig>;
}

type Signal = Parameters<typeof openAtMarket>[0];

function signalFor(k: Candle, upper: number, lower: number, stopMode: 'mid' | 'opp', targetR: number): Signal | null {
  const long = k.close > upper;
  if (!long && !(k.close < lower)) return null;
  const stop = stopMode === 'opp' ? (long ? lower : upper) : (upper + lower) / 2;
  const risk = Math.abs(k.close - stop);
  if (!(risk > 0)) return null;
  const target = long ? k.close + targetR * risk : k.close - targetR * risk;
  // openAtMarket reads only time/high/low of the trigger; a breakout has no candle pattern.
  const trigger = { kind: 'breakout', dir: long ? 'bull' : 'bear', time: k.time, high: k.high, low: k.low, factors: [], atArea: false } as unknown as PatternContext;
  return { plan: { entry: k.close, stop, target, rr: targetR }, dir: long ? 'bull' : 'bear', trigger, signalTime: k.time };
}

function closeAtMarket(open: OpenTradeState, k: Candle, config: BacktestConfig): DatBacktestTrade {
  const s = open.setup;
  const long = s.dir === 'bull';
  const risk = Math.abs(s.entry - s.stop);
  const exit = long ? k.open : k.open + config.spread;
  const moveR = risk > 0 ? (long ? exit - s.entry : s.entry - exit) / risk : 0;
  const resultR = Math.round((open.realizedR + open.remaining * moveR - config.commissionR) * 100) / 100;
  return {
    dir: s.dir,
    grade: s.grade,
    entry: s.entry,
    stop: s.stop,
    target: s.target,
    rr: s.rr,
    signalTime: open.signalTime,
    entryTime: open.entryTime,
    exitTime: k.time,
    resultR,
    pattern: 'breakout',
    confluence: 0,
  };
}

export function donchianBreakout(candles: readonly Candle[], tf: TF, options: SwingOptions = {}): DatVariantResult {
  const config: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, ...options.config };
  const lookback = Math.max(2, Math.floor(options.lookback ?? 20));
  const targetR = options.targetR ?? 2;
  const stopMode = options.stopMode ?? 'mid';
  const maxHold = options.maxHoldBars ?? 0;
  const recentFrom = candles[Math.floor(candles.length * RECENT_SPLIT)]?.time ?? 0;
  const trades: DatBacktestTrade[] = [];
  // Swing is a higher-timeframe idea; below H4 the session breakout is the right tool.
  if (TF_SECONDS[tf] < MIN_TF_SEC) return variantResult(trades, 0, recentFrom);
  if (candles.length <= lookback + 2) return variantResult(trades, 0, recentFrom);

  let skipped = 0;
  let open: OpenTradeState | null = null;
  let next: Signal | null = null;
  let barsHeld = 0;

  for (let i = 0; i < candles.length; i++) {
    const k = candles[i];
    if (next) {
      open = openAtMarket(next, k, config);
      if (!open) skipped++;
      else barsHeld = 0;
      next = null;
    }
    let closedThisBar = false;
    if (open) {
      barsHeld++;
      if (maxHold > 0 && barsHeld > maxHold) {
        trades.push(closeAtMarket(open, k, config));
        open = null;
        closedThisBar = true;
      } else {
        const stepped = stepOpenTrade(open, k, config);
        if ('done' in stepped) {
          trades.push({ ...stepped.done, pattern: 'breakout', confluence: 0 });
          open = null;
          closedThisBar = true;
        } else {
          open = stepped.open;
        }
      }
    }
    // Only look for a new breakout when flat and not on the bar a trade just closed.
    if (!open && !next && !closedThisBar && i >= lookback) {
      let upper = -Infinity;
      let lower = Infinity;
      for (let j = i - lookback; j < i; j++) {
        if (candles[j].high > upper) upper = candles[j].high;
        if (candles[j].low < lower) lower = candles[j].low;
      }
      if (upper > lower) next = signalFor(k, upper, lower, stopMode, targetR);
    }
  }
  return variantResult(trades, skipped, recentFrom);
}

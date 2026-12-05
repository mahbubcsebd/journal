import { DEFAULT_BACKTEST_CONFIG, sessionAt, stepOpenTrade, type OpenTradeState } from './backtest.js';
import type { PatternContext } from './dat/dat.js';
import { openAtMarket, variantResult } from './datBacktest.js';
import type { BacktestConfig, Candle, DatBacktestTrade, DatVariantResult, SessionKey, TF } from './types.js';
import { TF_SECONDS } from './types.js';

/**
 * London breakout, a simple benchmark that has nothing to do with SMC zones.
 * Asia range = high/low of the Asian session (00:00–06:00 UTC). The first London
 * candle that closes outside the range is the signal; enter at the next open,
 * stop at the middle of the range, target TARGET_R. One trade per day; anything
 * still open at EXIT_HOUR_UTC is closed at market.
 */

const DAY = 86_400;
const HOUR = 3_600;
const DEFAULT_EXIT_HOUR_UTC = 21;
const DEFAULT_TARGET_R = 2;
/** Above H1 a London session has too few candles to break out on. */
const MAX_TF_SEC = HOUR;
const RECENT_SPLIT = 0.7;

interface Range {
  start: number;
  high: number;
  low: number;
  traded: boolean;
}

type Signal = Parameters<typeof openAtMarket>[0];

function signalFor(k: Candle, r: Range, targetR: number): Signal | null {
  const long = k.close > r.high;
  if (!long && !(k.close < r.low)) return null;
  const stop = (r.high + r.low) / 2;
  const risk = Math.abs(k.close - stop);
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

/** Sweep knobs for the robustness runner; both default to the proven settings (2R, 21:00 UTC exit). */
export interface BreakoutOptions {
  config?: Partial<BacktestConfig>;
  /** reward:risk target multiple (default 2) */
  targetR?: number;
  /** UTC hour at which a still-open trade is closed at market (default 21) */
  exitHour?: number;
}

export function londonBreakout(candles: readonly Candle[], tf: TF, options: BreakoutOptions = {}): DatVariantResult {
  return sessionBreakout(candles, tf, 'asia', 'london', options);
}

/** New York breakout of the London session range (London 07–10 local), signal in New York 07–10 local. */
export function nyBreakout(candles: readonly Candle[], tf: TF, options: BreakoutOptions = {}): DatVariantResult {
  return sessionBreakout(candles, tf, 'london', 'newyork', options);
}

/** Range = `rangeSession` high/low of the UTC day; the first close outside it during `tradeSession` is the signal. */
function sessionBreakout(
  candles: readonly Candle[],
  tf: TF,
  rangeSession: SessionKey,
  tradeSession: SessionKey,
  options: BreakoutOptions = {},
): DatVariantResult {
  const config: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, ...options.config };
  const targetR = options.targetR ?? DEFAULT_TARGET_R;
  const exitHour = options.exitHour ?? DEFAULT_EXIT_HOUR_UTC;
  const recentFrom = candles[Math.floor(candles.length * RECENT_SPLIT)]?.time ?? 0;
  const trades: DatBacktestTrade[] = [];
  if (TF_SECONDS[tf] > MAX_TF_SEC) return variantResult(trades, 0, recentFrom);

  let skipped = 0;
  let range: Range | null = null;
  let next: Signal | null = null;
  let open: OpenTradeState | null = null;
  let exitAt = 0;

  for (const k of candles) {
    const start = Math.floor(k.time / DAY) * DAY;
    if (!range || range.start !== start) range = { start, high: -Infinity, low: Infinity, traded: false };

    if (next) {
      open = openAtMarket(next, k, config);
      if (!open) skipped++;
      next = null;
    }
    if (open && k.time >= exitAt) {
      trades.push(closeAtMarket(open, k, config));
      open = null;
    } else if (open) {
      const stepped = stepOpenTrade(open, k, config);
      if ('done' in stepped) {
        trades.push({ ...stepped.done, pattern: 'breakout', confluence: 0 });
        open = null;
      } else {
        open = stepped.open;
      }
    }

    const session = sessionAt(k.time);
    if (session === rangeSession) {
      range = { ...range, high: Math.max(range.high, k.high), low: Math.min(range.low, k.low) };
    } else if (session === tradeSession && !open && !range.traded && range.high > range.low) {
      next = signalFor(k, range, targetR);
      if (next) {
        range = { ...range, traded: true };
        exitAt = start + exitHour * HOUR;
      }
    }
  }
  return variantResult(trades, skipped, recentFrom);
}

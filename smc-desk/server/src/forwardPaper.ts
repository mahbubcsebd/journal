import { londonBreakout } from './breakout.js';
import { variantResult } from './datBacktest.js';
import { HISTORY, syncCandles } from './stream.js';
import { donchianBreakout } from './swingBreakout.js';
import type { BacktestConfig, Candle, DatVariantResult, TF } from './types.js';
import { TF_SECONDS } from './types.js';
import type { Provider } from './providers/index.js';

/**
 * Forward paper performance of the ONE proven edge — the London breakout — since a
 * fixed go-live date. It replays the deterministic `londonBreakout` (which fits no
 * parameters) over real stored candles from `since` onward, so this is genuine
 * out-of-sample forward tracking, not a backtest: every London breakout that has
 * happened since we committed to watching it, with its real outcome. Paper only.
 */

/** When forward tracking started. Everything before this is backtest, not forward. */
export const LONDON_FORWARD_SINCE = Math.floor(Date.parse(process.env.LONDON_FORWARD_SINCE ?? '2026-12-05T00:00:00Z') / 1000);

/** Realistic default spreads in price units (gold wide, majors tight). */
const DEFAULT_SPREAD: Record<string, number> = { XAUUSD: 0.2, EURUSD: 0.0001, GBPUSD: 0.0001, USDJPY: 0.01 };
/** Never pull more than this many candles for one forward window. */
const MAX_CANDLES = 60_000;

export interface ForwardReport {
  symbol: string;
  tf: TF;
  since: number;
  from: number;
  to: number;
  candles: number;
  spread: number;
  commissionR: number;
  result: DatVariantResult;
}

/** Pure core: window `all` candles to `since` and run the London breakout. */
export function forwardFrom(
  all: readonly Candle[],
  symbol: string,
  tf: TF,
  since: number,
  opts: { spread?: number; commissionR?: number } = {},
): ForwardReport {
  const window = all.filter((c) => c.time >= since);
  const spread = opts.spread ?? DEFAULT_SPREAD[symbol.toUpperCase()] ?? 0;
  const commissionR = opts.commissionR ?? 0;
  const result = londonBreakout(window, tf, { config: { spread, commissionR } as Partial<BacktestConfig> });
  return {
    symbol,
    tf,
    since,
    from: window[0]?.time ?? since,
    to: window.at(-1)?.time ?? since,
    candles: window.length,
    spread,
    commissionR,
    result,
  };
}

/**
 * London breakout trades on `symbol`/`tf` since `since` (epoch seconds). Pulls as much
 * history as the window needs (capped), filters to `since`, and runs the breakout.
 */
export async function forwardLondon(
  provider: Provider,
  symbol: string,
  tf: TF,
  since: number,
  opts: { spread?: number; commissionR?: number } = {},
): Promise<ForwardReport> {
  const nowSec = Math.floor(Date.now() / 1000);
  const needed = Math.ceil((nowSec - since) / TF_SECONDS[tf]) + 50;
  const count = Math.min(MAX_CANDLES, Math.max(HISTORY, needed));
  const all = (await syncCandles(provider, symbol, tf, count)).slice(0, -1);
  return forwardFrom(all, symbol, tf, since, opts);
}

/**
 * When swing forward tracking started. The swing Donchian breakout showed an edge
 * ONLY on XAUUSD and is regime-dependent (see DESIGN.md), so this is paper-only
 * forward tracking to test it out-of-sample before any live trust — never a live signal.
 */
export const SWING_FORWARD_SINCE = Math.floor(Date.parse(process.env.SWING_FORWARD_SINCE ?? '2026-12-07T00:00:00Z') / 1000);

export interface SwingForwardOpts {
  lookback?: number;
  targetR?: number;
  stopMode?: 'mid' | 'opp';
  spread?: number;
  commissionR?: number;
}

export interface SwingForwardReport extends ForwardReport {
  lookback: number;
  targetR: number;
  stopMode: 'mid' | 'opp';
}

/**
 * Pure core: run the Donchian swing breakout and keep only trades that ENTERED at or
 * after `since`. The window is primed with `lookback` bars before `since` so the first
 * forward signal uses a real channel, then those pre-`since` trades are dropped — so
 * every trade reported is genuinely out-of-sample.
 */
export function forwardSwingFrom(all: readonly Candle[], symbol: string, tf: TF, since: number, opts: SwingForwardOpts = {}): SwingForwardReport {
  const lookback = Math.max(2, Math.floor(opts.lookback ?? 20));
  const targetR = opts.targetR ?? 2;
  const stopMode = opts.stopMode ?? 'mid';
  const spread = opts.spread ?? DEFAULT_SPREAD[symbol.toUpperCase()] ?? 0;
  const commissionR = opts.commissionR ?? 0;
  // Prime the channel with bars before `since` (a little extra for safety).
  const prime = since - (lookback + 5) * TF_SECONDS[tf];
  const primed = all.filter((c) => c.time >= prime);
  const full = donchianBreakout(primed, tf, { lookback, targetR, stopMode, config: { spread, commissionR } as Partial<BacktestConfig> });
  const trades = full.trades.filter((t) => t.entryTime >= since);
  const fwd = primed.filter((c) => c.time >= since);
  return {
    symbol,
    tf,
    since,
    from: fwd[0]?.time ?? since,
    to: fwd.at(-1)?.time ?? since,
    candles: fwd.length,
    spread,
    commissionR,
    lookback,
    targetR,
    stopMode,
    result: variantResult(trades, 0, since),
  };
}

/** XAUUSD-style swing Donchian breakout since `since` (epoch seconds). Paper only. */
export async function forwardSwing(provider: Provider, symbol: string, tf: TF, since: number, opts: SwingForwardOpts = {}): Promise<SwingForwardReport> {
  const nowSec = Math.floor(Date.now() / 1000);
  const lookback = Math.max(2, Math.floor(opts.lookback ?? 20));
  const needed = Math.ceil((nowSec - since) / TF_SECONDS[tf]) + lookback + 60;
  const count = Math.min(MAX_CANDLES, Math.max(HISTORY, needed));
  const all = (await syncCandles(provider, symbol, tf, count)).slice(0, -1);
  return forwardSwingFrom(all, symbol, tf, since, opts);
}

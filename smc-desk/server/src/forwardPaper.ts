import { londonBreakout } from './breakout.js';
import { HISTORY, syncCandles } from './stream.js';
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

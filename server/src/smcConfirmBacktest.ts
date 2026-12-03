import { analyze } from './analysis/engine.js';
import {
  createHtfTrendTracker,
  DEFAULT_BACKTEST_CONFIG,
  stepOpenTrade,
  tryFillPending,
  type OpenTradeState,
  type PendingTradeState,
} from './backtest.js';
import { atrSeries, detectPatterns, type CandlePattern } from './dat/candlePatterns.js';
import type { PatternContext } from './dat/dat.js';
import { findFvgLevelSetup } from './dat/fvgLevel.js';
import { createKeyLevelTracker } from './dat/keyLevels.js';
import { openAtMarket, variantResult } from './datBacktest.js';
import type { BacktestConfig, Candle, DatBacktestTrade, DatVariantResult, Setup, TF } from './types.js';
import { HTF, TF_SECONDS } from './types.js';

/**
 * SMC setups with a D.A.T confirmation filter.
 *
 * smcLimit:  the normal SMC rule, a limit order at the zone edge.
 * smcZone:   wait for price to touch the zone, then for a confirmation candle in
 *            the setup's direction that overlaps the zone; enter at the next open,
 *            keep the SMC stop beyond the zone.
 * smcCandle: same entry, stop beyond the confirmation candle instead.
 * smcAligned: smcLimit, taken only when H4, H1 and M15 trends all agree with the setup
 *            (D.A.T triple alignment). M15 only, needs H1 candles.
 * fvgLevel:  the video's D.A.T rule: triple alignment, an untouched M15 FVG with a
 *            key level (PDH/PDL/PWH/PWL or session high/low) inside it, limit at
 *            the near edge, target at least 1:3 (dat/fvgLevel.ts).
 * A confirmation setup is dropped, with no loss, when price hits the SMC stop or
 * no confirmation comes within CONFIRM_BARS of the touch.
 */

export type SmcVariant = 'smcLimit' | 'smcZone' | 'smcCandle' | 'smcAligned' | 'fvgLevel';
const VARIANTS: readonly SmcVariant[] = ['smcLimit', 'smcZone', 'smcCandle', 'smcAligned', 'fvgLevel'];
/** Variants that need H4 + H1 + M15 alignment, M15 runs only. */
const ALIGNED_ONLY: readonly SmcVariant[] = ['smcAligned', 'fvgLevel'];
/** Triple alignment needs this chart timeframe, its HTF (H4) and the middle timeframe. */
export const ALIGN_TF: TF = 'M15';
export const ALIGN_MID_TF: TF = 'H1';

const WINDOW = 500;
const PATTERN_WINDOW = 60;
const MAX_WAIT_BARS = 60;
export const CONFIRM_BARS = 6;
const ZONE_TOL_ATR = 0.25;
const STOP_BUFFER_ATR = 0.1;
const RECENT_SPLIT = 0.7;

interface Waiting {
  setup: Setup;
  signalTime: number;
  index: number;
  touchIndex: number | null;
}

interface Entry {
  setup: Setup;
  stop: number;
  trigger: CandlePattern;
  signalTime: number;
}

interface State {
  waiting: Waiting | null;
  pending: PendingTradeState | null;
  next: Entry | null;
  open: OpenTradeState | null;
  pattern: string;
  used: Set<string>;
  trades: DatBacktestTrade[];
  dropped: number;
}

const newState = (): State => ({ waiting: null, pending: null, next: null, open: null, pattern: '', used: new Set(), trades: [], dropped: 0 });
const busy = (s: State) => Boolean(s.waiting || s.pending || s.next || s.open);

/** Confirmation candle closed on bar `i`, in the setup's direction, overlapping the zone. */
export function confirmationAt(candles: readonly Candle[], i: number, setup: Setup, atr: number): CandlePattern | null {
  const recent = candles.slice(Math.max(0, i - PATTERN_WINDOW + 1), i + 1);
  const last = detectPatterns(recent).at(-1);
  if (!last || last.index !== recent.length - 1 || last.dir !== setup.dir) return null;
  const tol = ZONE_TOL_ATR * atr;
  return last.low <= setup.zoneTop + tol && last.high >= setup.zoneBottom - tol ? last : null;
}

/** Advance a setup waiting for touch and confirmation; returns the next state of `w`. */
export function stepWaiting(
  w: Waiting,
  candles: readonly Candle[],
  i: number,
  atr: number,
): { kind: 'wait'; waiting: Waiting } | { kind: 'drop' } | { kind: 'confirm'; trigger: CandlePattern } {
  const k = candles[i];
  const s = w.setup;
  const long = s.dir === 'bull';
  let touchIndex = w.touchIndex;
  if (touchIndex === null) {
    const touched = long ? k.low <= s.zoneTop : k.high >= s.zoneBottom;
    const ranAway = long ? k.high >= s.target : k.low <= s.target;
    if (!touched) return ranAway || i - w.index > MAX_WAIT_BARS ? { kind: 'drop' } : { kind: 'wait', waiting: w };
    touchIndex = i;
  }
  const stopHit = long ? k.low <= s.stop : k.high >= s.stop;
  if (stopHit) return { kind: 'drop' };
  const trigger = confirmationAt(candles, i, s, atr);
  if (trigger) return { kind: 'confirm', trigger };
  return i - touchIndex >= CONFIRM_BARS ? { kind: 'drop' } : { kind: 'wait', waiting: { ...w, touchIndex } };
}

function toSignal(e: Entry): Parameters<typeof openAtMarket>[0] {
  const trigger: PatternContext = { ...e.trigger, factors: ['ob'], atArea: true };
  return { plan: { entry: e.setup.entry, stop: e.stop, target: e.setup.target, rr: e.setup.rr }, dir: e.setup.dir, trigger, signalTime: e.signalTime };
}

function closeIfDone(st: State, k: Candle, config: BacktestConfig) {
  if (!st.open) return;
  const stepped = stepOpenTrade(st.open, k, config);
  if ('done' in stepped) {
    st.trades.push({ ...stepped.done, pattern: st.pattern, confluence: 0 });
    st.open = null;
  } else {
    st.open = stepped.open;
  }
}

function stepState(v: SmcVariant, st: State, candles: readonly Candle[], i: number, atr: number, config: BacktestConfig) {
  const k = candles[i];
  if (st.next) {
    const e = st.next;
    st.next = null;
    st.open = openAtMarket(toSignal(e), k, config);
    st.pattern = e.trigger.kind;
    if (!st.open) st.dropped++;
  } else if (st.pending) {
    const res = tryFillPending(st.pending, k, i, config);
    if (res.status === 'closed') st.trades.push({ ...res.trade, pattern: st.pattern, confluence: 0 });
    if (res.status === 'opened') st.open = res.open;
    if (res.status === 'cancelled') st.dropped++;
    if (res.status !== 'pending') st.pending = null;
    return;
  } else if (st.waiting) {
    const res = stepWaiting(st.waiting, candles, i, atr);
    if (res.kind === 'wait') st.waiting = res.waiting;
    else {
      const w = st.waiting;
      st.waiting = null;
      if (res.kind === 'drop') st.dropped++;
      else {
        const buffer = STOP_BUFFER_ATR * atr;
        const candleStop = w.setup.dir === 'bull' ? res.trigger.low - buffer : res.trigger.high + buffer;
        st.next = { setup: w.setup, stop: v === 'smcCandle' ? candleStop : w.setup.stop, trigger: res.trigger, signalTime: k.time };
      }
    }
    return;
  }
  closeIfDone(st, k, config);
}

export async function smcConfirmBacktest(
  candles: readonly Candle[],
  symbol: string,
  tf: TF,
  options: { config?: Partial<BacktestConfig>; htfCandles?: readonly Candle[]; midCandles?: readonly Candle[] } = {},
): Promise<Record<Exclude<SmcVariant, 'smcAligned' | 'fvgLevel'>, DatVariantResult> & { smcAligned?: DatVariantResult; fvgLevel?: DatVariantResult }> {
  const config: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, ...options.config };
  const htf = options.htfCandles?.length ? HTF[tf] : null;
  const htfTrendAt = createHtfTrendTracker(options.htfCandles, htf, symbol);
  const canAlign = tf === ALIGN_TF && htf !== null && Boolean(options.midCandles?.length);
  const midTrendAt = createHtfTrendTracker(canAlign ? options.midCandles : undefined, ALIGN_MID_TF, symbol);
  const ltfSec = TF_SECONDS[tf];
  const atr = atrSeries(candles);
  const n = candles.length;
  const states: Record<SmcVariant, State> = { smcLimit: newState(), smcZone: newState(), smcCandle: newState(), smcAligned: newState(), fvgLevel: newState() };
  const variants = canAlign ? VARIANTS : VARIANTS.filter((v) => !ALIGNED_ONLY.includes(v));
  const levelsAt = createKeyLevelTracker(candles);
  const start = Math.min(120, Math.max(60, n - 1));

  for (let i = start; i < n; i++) {
    for (const v of variants) stepState(v, states[v], candles, i, atr[i], config);

    const idle = variants.filter((v) => !busy(states[v]));
    if (idle.length) {
      const k = candles[i];
      const htfTrend = htfTrendAt(k.time + ltfSec);
      const a = analyze(candles.slice(Math.max(0, i - WINDOW + 1), i + 1), { symbol, tf, htf, htfTrend });
      const setup = a.setup;
      if (setup && !setup.tapped) {
        const aligned = canAlign && a.trend === setup.dir && htfTrend === setup.dir && midTrendAt(k.time + ltfSec) === setup.dir;
        for (const v of idle) {
          if (v === 'fvgLevel') continue;
          const st = states[v];
          if (st.used.has(setup.obId)) continue;
          if (v === 'smcAligned' && !aligned) continue;
          st.used.add(setup.obId);
          if (v === 'smcLimit' || v === 'smcAligned') {
            st.pending = { setup, signalTime: k.time, index: i };
            st.pattern = 'limit';
          } else st.waiting = { setup, signalTime: k.time, index: i, touchIndex: null };
        }
      }
      const fl = states.fvgLevel;
      if (canAlign && !busy(fl) && a.trend !== 'neutral' && htfTrend === a.trend && midTrendAt(k.time + ltfSec) === a.trend) {
        const targets = a.liquidity.filter((l) => !l.swept).map((l) => l.price);
        const found = findFvgLevelSetup({ dir: a.trend, fvgs: a.fvgs, levels: levelsAt(i), targets, price: k.close, atr: atr[i] });
        if (found && !fl.used.has(found.obId)) {
          fl.used.add(found.obId);
          fl.pending = { setup: found, signalTime: k.time, index: i };
          fl.pattern = found.level.kind;
        }
      }
    }
    if (i % 40 === 0) await new Promise((res) => setImmediate(res));
  }

  const recentFrom = candles[Math.floor(n * RECENT_SPLIT)]?.time ?? 0;
  return {
    smcLimit: variantResult(states.smcLimit.trades, states.smcLimit.dropped, recentFrom),
    smcZone: variantResult(states.smcZone.trades, states.smcZone.dropped, recentFrom),
    smcCandle: variantResult(states.smcCandle.trades, states.smcCandle.dropped, recentFrom),
    ...(canAlign
      ? {
          smcAligned: variantResult(states.smcAligned.trades, states.smcAligned.dropped, recentFrom),
          fvgLevel: variantResult(states.fvgLevel.trades, states.fvgLevel.dropped, recentFrom),
        }
      : {}),
  };
}

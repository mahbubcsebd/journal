import { analyze } from './analysis/engine.js';
import { createHtfTrendTracker, DEFAULT_BACKTEST_CONFIG, inKillzone, sessionAt, stepOpenTrade, summarize, type OpenTradeState } from './backtest.js';
import { detectPatterns } from './dat/candlePatterns.js';
import { evaluateDat, withContext, type DatPlan, type PatternContext } from './dat/dat.js';
import type {
  BacktestConfig,
  BacktestStats,
  BacktestTrade,
  Candle,
  DatBacktestResult,
  DatBacktestTrade,
  DatVariantResult,
  Dir,
  Setup,
  TF,
} from './types.js';
import { HTF, SESSION_KEYS, TF_SECONDS } from './types.js';

/**
 * Walk-forward backtest of the D.A.T checklist.
 *
 * At each candle close the engine sees only closed LTF and HTF candles. A signal
 * at a close enters at the NEXT candle's open (market order, Ask for buys), with
 * the stop beyond the confirmation candle and the target from the D.A.T plan.
 * News is not tested: no historical calendar is stored.
 */

const WINDOW = 500;
/** Candles fed to pattern detection: enough for ATR and the recent-trigger window. */
const PATTERN_WINDOW = 60;
const RECENT_SPLIT = 0.7;
const VARIANTS = ['dat', 'trigger'] as const;

interface Signal {
  plan: DatPlan;
  dir: Dir;
  trigger: PatternContext;
  signalTime: number;
}

interface VariantState {
  open: OpenTradeState | null;
  meta: { pattern: string; confluence: number } | null;
  next: Signal | null;
  used: Set<number>;
  trades: DatBacktestTrade[];
  skipped: number;
}

const newState = (): VariantState => ({ open: null, meta: null, next: null, used: new Set(), trades: [], skipped: 0 });

/** Open a market trade at this candle's open; null when the geometry no longer works. */
export function openAtMarket(sig: Signal, k: Candle, config: BacktestConfig): OpenTradeState | null {
  if (config.killzone && !inKillzone(k.time)) return null;
  const long = sig.dir === 'bull';
  const entry = long ? k.open + config.spread : k.open;
  const { stop, target } = sig.plan;
  const risk = long ? entry - stop : stop - entry;
  const reward = long ? target - entry : entry - target;
  if (!(risk > config.spread) || !(reward > 0)) return null;
  const setup: Setup = {
    dir: sig.dir,
    obId: `dat-${sig.trigger.time}`,
    zoneTop: sig.trigger.high,
    zoneBottom: sig.trigger.low,
    entry,
    stop,
    target,
    targetKind: 'FIXED',
    rr: reward / risk,
    grade: 'A',
    checks: [],
    tapped: true,
  };
  return { setup, signalTime: sig.signalTime, entryTime: k.time, activeStop: stop, remaining: 1, realizedR: 0, partialTaken: false, movedToBe: false };
}

function stepVariant(st: VariantState, k: Candle, config: BacktestConfig): void {
  if (st.next) {
    const sig = st.next;
    st.next = null;
    st.open = openAtMarket(sig, k, config);
    st.meta = st.open ? { pattern: sig.trigger.kind, confluence: sig.trigger.factors.length } : null;
    if (!st.open) st.skipped++;
  }
  if (!st.open || !st.meta) return;
  const stepped = stepOpenTrade(st.open, k, config);
  if ('done' in stepped) {
    st.trades.push({ ...stepped.done, ...st.meta });
    st.open = null;
    st.meta = null;
  } else {
    st.open = stepped.open;
  }
}

function groupStats<T extends BacktestTrade>(trades: readonly T[], keyOf: (t: T) => string): Record<string, BacktestStats> {
  const keys = [...new Set(trades.map(keyOf))];
  return Object.fromEntries(keys.map((key) => [key, summarize(trades.filter((t) => keyOf(t) === key), 0)]));
}

export function variantResult(trades: readonly DatBacktestTrade[], skipped: number, recentFrom: number): DatVariantResult {
  return {
    stats: summarize(trades, skipped),
    byDir: {
      bull: summarize(trades.filter((t) => t.dir === 'bull'), 0),
      bear: summarize(trades.filter((t) => t.dir === 'bear'), 0),
    },
    byPattern: groupStats(trades, (t) => t.pattern),
    bySession: Object.fromEntries(SESSION_KEYS.map((s) => [s, summarize(trades.filter((t) => sessionAt(t.entryTime) === s), 0)])) as DatVariantResult['bySession'],
    recent: { from: recentFrom, stats: summarize(trades.filter((t) => t.entryTime >= recentFrom), 0) },
    trades: [...trades],
  };
}

export async function datBacktest(
  candles: readonly Candle[],
  symbol: string,
  tf: TF,
  digits: number,
  options: { config?: Partial<BacktestConfig>; htfCandles?: readonly Candle[] } = {},
): Promise<Omit<DatBacktestResult, 'smcLimit' | 'smcZone' | 'smcCandle' | 'smcAligned' | 'breakout' | 'nyBreakout'>> {
  const config: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, ...options.config };
  const htf = options.htfCandles?.length ? HTF[tf] : null;
  const htfTrendAt = createHtfTrendTracker(options.htfCandles, htf, symbol);
  const ltfSec = TF_SECONDS[tf];
  const n = candles.length;
  const states: Record<(typeof VARIANTS)[number], VariantState> = { dat: newState(), trigger: newState() };
  const start = Math.min(120, Math.max(60, n - 1));

  for (let i = start; i < n; i++) {
    const k = candles[i];
    for (const v of VARIANTS) stepVariant(states[v], k, config);

    const flat = VARIANTS.filter((v) => !states[v].open && !states[v].next);
    if (flat.length) {
      const window = candles.slice(Math.max(0, i - WINDOW + 1), i + 1);
      const a = analyze(window, { symbol, tf, htf, htfTrend: htfTrendAt(k.time + ltfSec) });
      const recent = window.slice(-PATTERN_WINDOW);
      const patterns = withContext(detectPatterns(recent), a);
      const r = evaluateDat({ analysis: a, patterns, closedCount: recent.length, price: k.close, events: [], now: 0 });
      for (const v of flat) {
        const st = states[v];
        const take = v === 'dat' ? r.verdict === 'ready' : r.trigger !== null;
        if (!take || !r.dir || !r.trigger || !r.plan || st.used.has(r.trigger.time)) continue;
        st.used.add(r.trigger.time);
        st.next = { plan: r.plan, dir: r.dir, trigger: r.trigger, signalTime: k.time };
      }
    }
    // Let live ticks through while a long run is computing.
    if (i % 40 === 0) await new Promise((res) => setImmediate(res));
  }

  const recentFrom = candles[Math.floor(n * RECENT_SPLIT)]?.time ?? 0;
  return {
    symbol,
    tf,
    digits,
    candles: n,
    from: candles[0]?.time ?? 0,
    to: candles[n - 1]?.time ?? 0,
    config,
    dat: variantResult(states.dat.trades, states.dat.skipped, recentFrom),
    trigger: variantResult(states.trigger.trades, states.trigger.skipped, recentFrom),
  };
}

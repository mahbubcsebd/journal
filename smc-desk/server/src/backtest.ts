import { calibrateWeights, regradeByCalibration } from './analysis/calibration.js';
import { isSniper } from './analysis/sniper.js';
import { analyze } from './analysis/engine.js';
import { inSession, SESSIONS } from './analysis/sessions.js';
import type {
  BacktestConfig,
  BacktestResult,
  BacktestStats,
  BacktestTrade,
  Candle,
  CheckBreakdown,
  CheckKey,
  CheckWeights,
  Grade,
  SessionKey,
  Setup,
  TF,
  Trend,
  WeekdayKey,
} from './types.js';
import { CHECK_KEYS, HTF, SESSION_KEYS, TF_SECONDS, WEEKDAY_KEYS } from './types.js';

/**
 * Walk-forward backtest of the setup rules.
 *
 * At every candle close the engine only sees LTF and HTF candles whose bars have
 * already closed (strictly zero look-ahead). Orders simulate Bid/Ask fills with
 * configurable spread, round-trip commission, partial TP at +1R and BE stops.
 */

const WINDOW = 500;
const MAX_WAIT_BARS = 60;

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  spread: 0,
  commissionR: 0,
  partialTp: false,
  breakEven: false,
  killzone: false,
  sniperOnly: false,
};

/** London or New York session, where ICT traders take their entries. */
export function inKillzone(t: number): boolean {
  const s = sessionAt(t);
  return s === 'london' || s === 'newyork';
}

export interface BacktestOptions {
  config?: Partial<BacktestConfig>;
  htfCandles?: readonly Candle[];
  peerCandles?: readonly Candle[];
  checkWeights?: Partial<CheckWeights>;
  /** Start bar index in `candles` (used for walk-forward out-of-sample evaluation). */
  startIndex?: number;
}

export interface OpenTradeState {
  setup: Setup;
  signalTime: number;
  entryTime: number;
  activeStop: number;
  remaining: number;
  realizedR: number;
  partialTaken: boolean;
  movedToBe: boolean;
}

export interface PendingTradeState {
  setup: Setup;
  signalTime: number;
  index: number;
}

function roundR(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function makeDoneTrade(
  open: Pick<OpenTradeState, 'setup' | 'signalTime' | 'entryTime'>,
  exitTime: number,
  resultR: number,
  exitReason: 'tp' | 'sl' | 'be',
): BacktestTrade {
  const s = open.setup;
  return {
    dir: s.dir,
    grade: s.grade,
    entry: s.entry,
    stop: s.stop,
    target: s.target,
    rr: s.rr,
    signalTime: open.signalTime,
    entryTime: open.entryTime,
    exitTime,
    resultR,
    exitReason,
    checks: s.checks,
  };
}

/** Advance a pending limit setup through one candle, returning fill/cancel status. */
export function tryFillPending(
  pending: PendingTradeState,
  k: Candle,
  barIndex: number,
  config: BacktestConfig,
):
  | { status: 'opened'; open: OpenTradeState }
  | { status: 'closed'; trade: BacktestTrade }
  | { status: 'cancelled' }
  | { status: 'pending' } {
  const s = pending.setup;
  const long = s.dir === 'bull';
  const spread = config.spread;
  const fillable = Math.abs(s.entry - s.stop) > spread && (!config.killzone || inKillzone(k.time));
  const touched = fillable && (long ? k.low + spread <= s.entry : k.high >= s.entry);

  if (touched) {
    const opened: OpenTradeState = {
      setup: s,
      signalTime: pending.signalTime,
      entryTime: k.time,
      activeStop: s.stop,
      remaining: 1,
      realizedR: 0,
      partialTaken: false,
      movedToBe: false,
    };
    const sameBarStop = long ? k.low <= s.stop : k.high + spread >= s.stop;
    if (sameBarStop) {
      return { status: 'closed', trade: makeDoneTrade(opened, k.time, roundR(-1 - config.commissionR), 'sl') };
    }
    return { status: 'opened', open: opened };
  }

  const targetMissedFill = long ? k.high >= s.target : k.low + spread <= s.target;
  if (targetMissedFill || barIndex - pending.index > MAX_WAIT_BARS) {
    return { status: 'cancelled' };
  }
  return { status: 'pending' };
}

/** Advance an open position through one candle without mutating `state`. */
export function stepOpenTrade(
  state: OpenTradeState,
  k: Candle,
  config: BacktestConfig,
): { done: BacktestTrade } | { open: OpenTradeState } {
  const s = state.setup;
  const long = s.dir === 'bull';
  const spread = config.spread;

  // Conservative rule: always test active SL before target/milestones inside the same bar.
  const stopHit = long ? k.low <= state.activeStop : k.high + spread >= state.activeStop;
  if (stopHit) {
    const stopR = state.movedToBe ? 0 : -1;
    const total = roundR(state.realizedR + state.remaining * stopR - config.commissionR);
    return { done: makeDoneTrade(state, k.time, total, state.movedToBe ? 'be' : 'sl') };
  }

  const targetHit = long ? k.high >= s.target : k.low + spread <= s.target;
  if (targetHit) {
    const rawR =
      config.partialTp && !state.partialTaken && s.rr > 1
        ? 0.5 * 1 + 0.5 * s.rr
        : state.realizedR + state.remaining * s.rr;
    return { done: makeDoneTrade(state, k.time, roundR(rawR - config.commissionR), 'tp') };
  }

  if (s.rr > 1) {
    const risk = Math.abs(s.entry - s.stop);
    const oneR = long ? s.entry + risk : s.entry - risk;
    const oneRHit = long ? k.high >= oneR : k.low + spread <= oneR;
    if (oneRHit) {
      const takePartial = config.partialTp && !state.partialTaken;
      const moveBe = config.breakEven && !state.movedToBe;
      return {
        open: {
          ...state,
          realizedR: takePartial ? state.realizedR + 0.5 : state.realizedR,
          remaining: takePartial ? 0.5 : state.remaining,
          partialTaken: state.partialTaken || takePartial,
          activeStop: moveBe ? s.entry : state.activeStop,
          movedToBe: state.movedToBe || moveBe,
        },
      };
    }
  }

  return { open: state };
}

/**
 * Incrementally tracks HTF trend using only HTF bars whose close time
 * (`bar.time + TF_SECONDS[htf]`) is at or before the current LTF bar close.
 */
export function createHtfTrendTracker(htfCandles: readonly Candle[] | undefined, htf: TF | null, symbol: string) {
  if (!htf || !htfCandles || htfCandles.length === 0) {
    return () => null as Trend | null;
  }
  const htfSec = TF_SECONDS[htf];
  let cursor = 0;
  let lastEval = -1;
  let cached: Trend = 'neutral';

  return (ltfCloseTime: number): Trend => {
    while (cursor < htfCandles.length && htfCandles[cursor].time + htfSec <= ltfCloseTime) {
      cursor++;
    }
    if (cursor !== lastEval) {
      lastEval = cursor;
      cached =
        cursor >= 60
          ? analyze(htfCandles.slice(Math.max(0, cursor - WINDOW), cursor), { symbol, tf: htf }).trend
          : 'neutral';
    }
    return cached;
  };
}

const UTC_DAYS: readonly WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function sessionAt(t: number): SessionKey {
  const found = SESSIONS.find((r) => inSession(r, t));
  return found ? found.name : 'off';
}

export function weekdayAt(t: number): WeekdayKey {
  return UTC_DAYS[new Date(t * 1000).getUTCDay()];
}

export function summarize(trades: readonly BacktestTrade[], cancelled: number): BacktestStats {
  const wins = trades.filter((t) => t.resultR > 0);
  const losses = trades.filter((t) => t.resultR < 0);
  const totalR = roundR(trades.reduce((s, t) => s + t.resultR, 0));
  const gain = wins.reduce((s, t) => s + t.resultR, 0);
  const loss = -losses.reduce((s, t) => s + t.resultR, 0);
  const avgR = trades.length ? roundR(totalR / trades.length) : 0;
  const avgWinR = wins.length ? roundR(gain / wins.length) : 0;
  const avgLossR = losses.length ? roundR(loss / losses.length) : 0;
  const expectancy = trades.length
    ? roundR((wins.length / trades.length) * avgWinR - (losses.length / trades.length) * avgLossR)
    : 0;
  let equity = 0;
  let peak = 0;
  let maxDrawdownR = 0;
  for (const t of trades) {
    equity += t.resultR;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
  }
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    totalR,
    avgR,
    expectancy,
    avgWinR,
    avgLossR,
    profitFactor: loss > 0 ? gain / loss : null,
    maxDrawdownR: roundR(maxDrawdownR),
    cancelled,
  };
}

function statsByKey<K extends string>(
  keys: readonly K[],
  trades: readonly BacktestTrade[],
  pick: (t: BacktestTrade) => K,
): Record<K, BacktestStats> {
  return Object.fromEntries(keys.map((k) => [k, summarize(trades.filter((t) => pick(t) === k), 0)])) as Record<K, BacktestStats>;
}

export function buildCheckBreakdown(trades: readonly BacktestTrade[]): Record<CheckKey, CheckBreakdown> {
  return Object.fromEntries(
    CHECK_KEYS.map((key) => [
      key,
      {
        passed: summarize(trades.filter((t) => t.checks?.some((c) => c.key === key && c.ok)), 0),
        failed: summarize(trades.filter((t) => t.checks?.some((c) => c.key === key && !c.ok)), 0),
      },
    ]),
  ) as Record<CheckKey, CheckBreakdown>;
}

export async function backtest(
  candles: readonly Candle[],
  symbol: string,
  tf: TF,
  digits: number,
  options: BacktestOptions = {},
): Promise<BacktestResult> {
  const config: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, ...options.config };
  const htf = options.htfCandles?.length ? HTF[tf] : null;
  const htfTrendAt = createHtfTrendTracker(options.htfCandles, htf, symbol);
  const peer = options.peerCandles;
  let peerCursor = 0;
  const ltfSec = TF_SECONDS[tf];

  const n = candles.length;
  const trades: BacktestTrade[] = [];
  const used = new Set<string>();
  let cancelled = 0;
  let pending: PendingTradeState | null = null;
  let open: OpenTradeState | null = null;

  const defaultStart = Math.min(120, Math.max(60, n - 1));
  const start = options.startIndex !== undefined ? Math.max(defaultStart, Math.min(n, options.startIndex)) : defaultStart;
  for (let i = start; i < n; i++) {
    const k = candles[i];

    if (open) {
      const stepped = stepOpenTrade(open, k, config);
      if ('done' in stepped) {
        trades.push(stepped.done);
        open = null;
      } else {
        open = stepped.open;
      }
    } else if (pending) {
      const res = tryFillPending(pending, k, i, config);
      if (res.status === 'closed') {
        trades.push(res.trade);
        pending = null;
      } else if (res.status === 'opened') {
        open = res.open;
        pending = null;
      } else if (res.status === 'cancelled') {
        pending = null;
        cancelled++;
      }
    }

    if (!open && !pending) {
      while (peer && peerCursor < peer.length && peer[peerCursor].time <= k.time) peerCursor++;
      const htfTrend = htfTrendAt(k.time + ltfSec);
      const a = analyze(candles.slice(Math.max(0, i - WINDOW + 1), i + 1), {
        symbol,
        tf,
        htf,
        htfTrend,
        peerCandles: peer ? peer.slice(Math.max(0, peerCursor - WINDOW), peerCursor) : undefined,
        checkWeights: options.checkWeights,
      });
      if (a.setup && !a.setup.tapped && !used.has(a.setup.obId) && (!config.sniperOnly || isSniper(a.setup))) {
        used.add(a.setup.obId);
        pending = { setup: a.setup, signalTime: k.time, index: i };
      }
    }
    // Let live ticks through while a long run is computing.
    if (i % 40 === 0) await new Promise((r) => setImmediate(r));
  }

  const grades: Grade[] = ['A', 'B', 'C'];
  const byCheck = buildCheckBreakdown(trades);
  const { weights, rows: calibration } = calibrateWeights(byCheck);
  return {
    symbol,
    tf,
    digits,
    candles: n,
    from: candles[0]?.time ?? 0,
    to: candles[n - 1]?.time ?? 0,
    config,
    stats: summarize(trades, cancelled),
    byGrade: statsByKey(grades, trades, (t) => t.grade),
    byCalibratedGrade: regradeByCalibration(trades, weights, summarize),
    bySession: statsByKey(SESSION_KEYS, trades, (t) => sessionAt(t.entryTime)),
    byWeekday: statsByKey(WEEKDAY_KEYS, trades, (t) => weekdayAt(t.entryTime)),
    byCheck,
    calibration,
    weights,
    trades,
  };
}

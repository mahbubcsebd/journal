import { DEFAULT_BACKTEST_CONFIG, stepOpenTrade, type OpenTradeState } from '../backtest.js';
import { variantResult } from '../datBacktest.js';
import type { BacktestConfig, Candle, DatBacktestTrade, DatVariantResult, Dir, Setup, TF } from '../types.js';
import { TF_SECONDS } from '../types.js';
import { utcOffset } from './sessions.js';

/**
 * ICT "Silver Bullet" — a mechanical, backtestable version so its edge can be measured.
 *
 * Classic rule: inside one fixed 1-hour window (New York 10:00–11:00 ET by default),
 * a displacement leg leaves a Fair Value Gap (FVG). You enter on the retrace back into
 * that gap, in the direction of the displacement, stop beyond the swing that made it,
 * and target a fixed R.
 *
 * This implementation, candle by candle:
 *   1. Only on a timeframe ≤ M15 (the Silver Bullet is a low-TF model).
 *   2. The first FVG whose third candle closes inside the window arms a limit at the
 *      gap's midpoint (consequent encroachment, CE).
 *   3. The limit fills if a later candle (still inside the window) trades to the CE.
 *   4. Stop = the swing low/high of the 3-candle leg; target = CE ± TARGET_R × risk.
 *   5. One setup per day; anything open at EXIT is closed at market.
 *
 * The entry level (CE), fixed-R target and displacement-direction bias are the simplest
 * faithful choices. VERDICT (real XAUUSD, spread 0.2, 2026-12-05): no edge — M5 −3.5R
 * (31 trades, PF 0.84), M15 −4.8R (42 trades, PF 0.79), both recent windows negative.
 * Kept as a research/backtest strategy only; it is never used in the live brief or alerts,
 * and it is not tuned further (adding an HTF filter did not change the conclusion for SMC).
 */

const DAY = 86_400;
const HOUR = 3_600;
/** Hold a filled trade at most this long after the window opens, then close at market. */
const MAX_HOLD_HOURS = 5;
const TARGET_R = 2;
/** Above M15 an hour has too few candles for a displacement + retrace. */
const MAX_TF_SEC = 900;
const RECENT_SPLIT = 0.7;

/** Silver Bullet windows, in New York (ET) clock hours — all three classic ICT windows. */
export const SB_WINDOWS = {
  london: { from: 3, to: 4 },
  nyAm: { from: 10, to: 11 },
  nyPm: { from: 14, to: 15 },
} as const;
export type SbWindowKey = keyof typeof SB_WINDOWS;

export interface Fvg {
  dir: Dir;
  /** bottom / top of the gap (bottom < top) */
  gapLow: number;
  gapTop: number;
  /** swing extremes of the 3-candle leg that made the gap */
  swingLow: number;
  swingHigh: number;
}

/**
 * The 3-candle FVG on (a, b, c) with b the displacement: bullish when a.high < c.low
 * (gap above), bearish when a.low > c.high (gap below). Null when the candles overlap.
 */
export function findFvg(a: Candle, b: Candle, c: Candle): Fvg | null {
  const swingLow = Math.min(a.low, b.low, c.low);
  const swingHigh = Math.max(a.high, b.high, c.high);
  if (a.high < c.low) return { dir: 'bull', gapLow: a.high, gapTop: c.low, swingLow, swingHigh };
  if (a.low > c.high) return { dir: 'bear', gapLow: c.high, gapTop: a.low, swingLow, swingHigh };
  return null;
}

/** NY clock hour [0,24) at epoch second `t`. */
function nyHour(t: number): number {
  return Math.floor(((t + utcOffset('newyork', t)) % DAY) / HOUR);
}

/** Start of the NY calendar day containing `t`, as a UTC epoch second. */
function nyDayStart(t: number): number {
  const offset = utcOffset('newyork', t);
  return Math.floor((t + offset) / DAY) * DAY - offset;
}

interface Pending {
  fvg: Fvg;
  entry: number;
  stop: number;
  target: number;
  ce: number;
  signalTime: number;
  expireAt: number;
  exitAt: number;
}

function plan(fvg: Fvg, config: BacktestConfig): { entry: number; stop: number; target: number; ce: number } | null {
  const ce = (fvg.gapLow + fvg.gapTop) / 2;
  const long = fvg.dir === 'bull';
  // Longs pay the spread on entry (Ask), same convention as the market-order harness.
  const entry = long ? ce + config.spread : ce;
  const stop = long ? fvg.swingLow : fvg.swingHigh;
  const risk = long ? entry - stop : stop - entry;
  if (!(risk > config.spread)) return null;
  const target = long ? entry + TARGET_R * risk : entry - TARGET_R * risk;
  return { entry, stop, target, ce };
}

function openFrom(p: Pending, dir: Dir, fillTime: number): OpenTradeState {
  const setup: Setup = {
    dir,
    obId: `sb-${p.signalTime}`,
    zoneTop: p.fvg.gapTop,
    zoneBottom: p.fvg.gapLow,
    entry: p.entry,
    stop: p.stop,
    target: p.target,
    targetKind: 'FIXED',
    rr: TARGET_R,
    grade: 'A',
    checks: [],
    tapped: true,
  };
  return { setup, signalTime: p.signalTime, entryTime: fillTime, activeStop: p.stop, remaining: 1, realizedR: 0, partialTaken: false, movedToBe: false };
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
    pattern: 'silverBullet',
    confluence: 0,
  };
}

/** Silver Bullet backtest over `candles`; `window` picks the ET hour (default NY AM 10–11). */
export function silverBullet(
  candles: readonly Candle[],
  tf: TF,
  options: { config?: Partial<BacktestConfig>; window?: SbWindowKey } = {},
): DatVariantResult {
  const config: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, ...options.config };
  const win = SB_WINDOWS[options.window ?? 'nyAm'];
  const recentFrom = candles[Math.floor(candles.length * RECENT_SPLIT)]?.time ?? 0;
  const trades: DatBacktestTrade[] = [];
  if (TF_SECONDS[tf] > MAX_TF_SEC) return variantResult(trades, 0, recentFrom);

  let pending: Pending | null = null;
  let open: OpenTradeState | null = null;
  let openExitAt = 0;
  const tradedDays = new Set<number>();

  const step = (state: OpenTradeState, k: Candle, exitAt: number) => {
    if (k.time >= exitAt) {
      trades.push(closeAtMarket(state, k, config));
      return null;
    }
    const stepped = stepOpenTrade(state, k, config);
    if ('done' in stepped) {
      trades.push({ ...stepped.done, pattern: 'silverBullet', confluence: 0 });
      return null;
    }
    return stepped.open;
  };

  for (let i = 0; i < candles.length; i++) {
    const k = candles[i];

    // 1) Manage an open trade first.
    if (open) {
      open = step(open, k, openExitAt);
    }

    // 2) Try to fill a resting limit (only inside the window).
    if (pending && !open) {
      if (k.time >= pending.expireAt) {
        pending = null;
      } else {
        const long = pending.fvg.dir === 'bull';
        const hit = long ? k.low <= pending.ce : k.high >= pending.ce;
        if (hit) {
          // Step the fill candle itself so an intrabar stop/target is caught.
          openExitAt = pending.exitAt;
          open = step(openFrom(pending, pending.fvg.dir, k.time), k, openExitAt);
          pending = null;
        }
      }
    }

    // 3) Arm a new limit from the first FVG that closes inside today's window.
    if (!pending && !open && i >= 2 && nyHour(k.time) >= win.from && nyHour(k.time) < win.to) {
      const dayStart = nyDayStart(k.time);
      if (!tradedDays.has(dayStart)) {
        const fvg = findFvg(candles[i - 2], candles[i - 1], k);
        const geom = fvg ? plan(fvg, config) : null;
        if (fvg && geom) {
          pending = {
            fvg,
            ...geom,
            signalTime: k.time,
            expireAt: dayStart + win.to * HOUR,
            exitAt: dayStart + (win.from + MAX_HOLD_HOURS) * HOUR,
          };
          tradedDays.add(dayStart);
        }
      }
    }
  }

  return variantResult(trades, 0, recentFrom);
}

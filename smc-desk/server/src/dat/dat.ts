// Copy of journal src/lib/desk/dat.ts — keep the two files identical apart from import paths.
import type { CandlePattern } from "./candlePatterns.js";
import type { Analysis, Dir, EconomicEvent } from "../types.js";

/**
 * D.A.T: Direction (key levels + trend), Area (retracement + confirmation candle),
 * Trigger (timeframes agree, confluence, no news). A candle pattern alone is not a
 * signal; it only counts when it forms at a zone in the direction of the trend.
 */

export type Factor = "ob" | "fvg" | "ote" | "level" | "liquidity" | "sweep" | "location";

export interface PatternContext extends CandlePattern {
  factors: Factor[];
  /** formed at a zone or level, not in empty space */
  atArea: boolean;
}

export type DatKey = "levels" | "trend" | "retrace" | "confirm" | "timeframe" | "confluence" | "news";
export type DatGroup = "D" | "A" | "T";
export type DatVerdict = "ready" | "wait" | "avoid";

export interface DatItem {
  key: DatKey;
  group: DatGroup;
  ok: boolean;
}

export interface DatPlan {
  entry: number;
  stop: number;
  target: number;
  rr: number;
}

export interface DatResult {
  dir: Dir | null;
  items: DatItem[];
  verdict: DatVerdict;
  /** first unmet check, what to wait for */
  next: DatKey | null;
  support: number | null;
  resistance: number | null;
  trigger: PatternContext | null;
  plan: DatPlan | null;
  news: EconomicEvent | null;
}

/** Zone overlap slack and stop buffer, as shares of ATR. */
const ZONE_TOL_ATR = 0.25;
const STOP_BUFFER_ATR = 0.1;
/** A confirmation candle older than this many closed bars is stale. */
export const RECENT_BARS = 3;
export const MIN_CONFLUENCE = 2;
export const MIN_RR = 1.5;
const FALLBACK_RR = 2;
export const NEWS_WINDOW_SEC = 30 * 60;

const overlaps = (lo: number, hi: number, bottom: number, top: number, tol: number) => lo <= top + tol && hi >= bottom - tol;

/** Which zones and levels a pattern formed at. */
export function patternFactors(p: CandlePattern, a: Analysis): Factor[] {
  const tol = ZONE_TOL_ATR * a.atr;
  const f: Factor[] = [];
  const touches = (bottom: number, top: number) => overlaps(p.low, p.high, bottom, top, tol);

  const ob = a.orderBlocks.some(
    (o) => o.dir === p.dir && o.createdTime <= p.time && (!o.mitigated || (o.mitigatedTime ?? 0) >= p.start) && touches(o.bottom, o.top),
  );
  if (ob) f.push("ob");
  if (a.fvgs.some((g) => g.dir === p.dir && g.time < p.start && touches(g.bottom, g.top))) f.push("fvg");
  if (a.ote && a.ote.dir === p.dir && touches(a.ote.bottom, a.ote.top)) f.push("ote");
  if (a.levels.some((l) => touches(l.price, l.price))) f.push("level");
  const pool = p.dir === "bull" ? "sell" : "buy";
  if (a.liquidity.some((l) => l.side === pool && touches(l.price, l.price))) f.push("liquidity");
  if (a.sweeps.some((s) => s.side === pool && s.time >= p.start && s.time <= p.time)) f.push("sweep");
  if (a.range && (p.dir === "bull" ? p.low < a.range.eq : p.high > a.range.eq)) f.push("location");
  return f;
}

export function withContext(patterns: readonly CandlePattern[], a: Analysis): PatternContext[] {
  return patterns.map((p) => {
    const factors = patternFactors(p, a);
    return { ...p, factors, atArea: factors.some((x) => x !== "location") };
  });
}

/** Recent swing points used as classic support and resistance. */
const SWING_LEVELS = 6;

/** Nearest support below and resistance above price from swings, zones and levels. */
export function nearestLevels(a: Analysis, price: number) {
  const prices = [
    ...a.swings.slice(-SWING_LEVELS).map((s) => s.price),
    ...a.orderBlocks.filter((o) => !o.mitigated).flatMap((o) => [o.top, o.bottom]),
    ...a.levels.map((l) => l.price),
    ...a.liquidity.filter((l) => !l.swept).map((l) => l.price),
  ];
  const below = prices.filter((x) => x < price);
  const above = prices.filter((x) => x > price);
  return {
    support: below.length ? Math.max(...below) : null,
    resistance: above.length ? Math.min(...above) : null,
    above: above.sort((x, y) => x - y),
    below: below.sort((x, y) => y - x),
  };
}

function buildPlan(dir: Dir, trigger: CandlePattern, price: number, atr: number, targets: number[]): DatPlan | null {
  const buffer = STOP_BUFFER_ATR * atr;
  const stop = dir === "bull" ? trigger.low - buffer : trigger.high + buffer;
  const risk = dir === "bull" ? price - stop : stop - price;
  if (!(risk > 0)) return null;
  const reward = (x: number) => (dir === "bull" ? x - price : price - x);
  const target = targets.find((x) => reward(x) / risk >= MIN_RR) ?? (dir === "bull" ? price + FALLBACK_RR * risk : price - FALLBACK_RR * risk);
  return { entry: price, stop, target, rr: reward(target) / risk };
}

interface DatInput {
  analysis: Analysis;
  patterns: readonly PatternContext[];
  /** number of closed candles the patterns were found in */
  closedCount: number;
  price: number;
  events: readonly EconomicEvent[];
  /** unix seconds; 0 skips the news check (replay, not loaded yet) */
  now: number;
}

export function evaluateDat({ analysis: a, patterns, closedCount, price, events, now }: DatInput): DatResult {
  const dir: Dir | null = a.trend === "neutral" ? null : a.trend;
  const levels = nearestLevels(a, price);
  const news = now > 0 ? (events.find((e) => e.impact === "High" && Math.abs(e.timestamp - now) <= NEWS_WINDOW_SEC) ?? null) : null;

  const trigger =
    dir === null
      ? null
      : ([...patterns].reverse().find((p) => p.dir === dir && p.atArea && p.index >= closedCount - RECENT_BARS) ?? null);

  const ref = trigger ? (dir === "bull" ? trigger.low : trigger.high) : price;
  const inOte = Boolean(a.ote && a.ote.dir === dir && ref >= a.ote.bottom && ref <= a.ote.top);
  const inHalf = Boolean(a.range && (dir === "bull" ? ref < a.range.eq : ref > a.range.eq));

  const items: DatItem[] = [
    { key: "levels", group: "D", ok: levels.support !== null && levels.resistance !== null },
    { key: "trend", group: "D", ok: dir !== null },
    { key: "retrace", group: "A", ok: dir !== null && (inOte || inHalf) },
    { key: "confirm", group: "A", ok: trigger !== null },
    { key: "timeframe", group: "T", ok: dir !== null && (a.htfTrend === null || a.htfTrend === dir) },
    { key: "confluence", group: "T", ok: (trigger?.factors.length ?? 0) >= MIN_CONFLUENCE },
    { key: "news", group: "T", ok: news === null },
  ];

  const plan = dir && trigger ? buildPlan(dir, trigger, price, a.atr, dir === "bull" ? levels.above : levels.below) : null;
  const next = items.find((x) => !x.ok)?.key ?? null;
  const verdict: DatVerdict = dir === null || news ? "avoid" : next === null && plan && plan.rr >= MIN_RR ? "ready" : "wait";

  return { dir, items, verdict, next, support: levels.support, resistance: levels.resistance, trigger, plan, news };
}

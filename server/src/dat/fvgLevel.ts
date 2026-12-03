import type { Dir, FVG, Setup } from '../types.js';
import type { MarkedLevel } from './keyLevels.js';

/**
 * D.A.T trigger from the video: an M15 fair value gap in the trend direction that
 * a key level (previous day/week or session high/low) runs through. Limit order at
 * the near edge of the gap, stop beyond the gap and the level, target the next key
 * level at least MIN_RR away (or MIN_RR itself when none is).
 */

export const FVG_LEVEL_MIN_RR = 3;
/** Slack when testing whether a level sits inside a gap, as a share of ATR. */
const LEVEL_TOL_ATR = 0.25;
const STOP_BUFFER_ATR = 0.1;
/** Gaps further than this from price are not a near-term entry. */
const MAX_DISTANCE_ATR = 3;

export interface FvgLevelInput {
  dir: Dir;
  fvgs: readonly FVG[];
  levels: readonly MarkedLevel[];
  /** extra target candidates (unswept liquidity) */
  targets: readonly number[];
  price: number;
  atr: number;
}

export interface FvgLevelSetup extends Setup {
  level: MarkedLevel;
}

export function findFvgLevelSetup({ dir, fvgs, levels, targets, price, atr }: FvgLevelInput): FvgLevelSetup | null {
  if (!(atr > 0)) return null;
  const long = dir === 'bull';
  const tol = LEVEL_TOL_ATR * atr;
  const edge = (g: FVG) => (long ? g.top : g.bottom);

  const candidates = fvgs
    .filter((g) => g.dir === dir && !g.mitigated && (long ? g.top < price : g.bottom > price) && Math.abs(price - edge(g)) <= MAX_DISTANCE_ATR * atr)
    .sort((a, b) => Math.abs(price - edge(a)) - Math.abs(price - edge(b)));

  for (const g of candidates) {
    const level = levels.find((l) => l.price >= g.bottom - tol && l.price <= g.top + tol);
    if (!level) continue;
    const entry = edge(g);
    const buffer = STOP_BUFFER_ATR * atr;
    const stop = long ? Math.min(g.bottom, level.price) - buffer : Math.max(g.top, level.price) + buffer;
    const risk = Math.abs(entry - stop);
    if (!(risk > 0)) continue;
    const rr = (x: number) => (long ? x - entry : entry - x) / risk;
    const pool = [...levels.map((l) => l.price), ...targets].filter((x) => rr(x) >= FVG_LEVEL_MIN_RR).sort((a, b) => rr(a) - rr(b));
    const target = pool[0] ?? (long ? entry + FVG_LEVEL_MIN_RR * risk : entry - FVG_LEVEL_MIN_RR * risk);
    return {
      dir,
      obId: `${g.id}:${level.kind}`,
      zoneTop: g.top,
      zoneBottom: g.bottom,
      entry,
      stop,
      target,
      targetKind: pool[0] === undefined ? 'FIXED' : 'RANGE',
      rr: rr(target),
      grade: 'A',
      checks: [],
      tapped: false,
      level,
    };
  }
  return null;
}

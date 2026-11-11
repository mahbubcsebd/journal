import type { Candle, ReactionOutcome, ZoneSide } from '../types.js';
import { REACTION_RULES as R } from './rules.js';

export interface ZoneBand {
  top: number;
  bottom: number;
}

export interface TouchLabel {
  outcome: ReactionOutcome;
  reactedTwo: boolean;
  /** deepest point as a fraction of zone height */
  penetration: number;
  mfeAtr: number;
  barsToReact: number | null;
}

const EPS = 1e-9;

/**
 * Label one touch. `touchIndex` is the first bar whose range entered the band.
 * The touch bar itself can only fail (its close may already be through the zone);
 * a reaction is looked for from the next bar on, because the order of high and
 * low inside a bar is unknown. Returns null while the outcome is still open.
 */
export function labelTouch(
  candles: readonly Candle[],
  touchIndex: number,
  band: ZoneBand,
  side: ZoneSide,
  atr: number,
): TouchLabel | null {
  if (!(atr > 0)) return null;
  const support = side === 'support';
  const near = support ? band.top : band.bottom;
  const far = support ? band.bottom : band.top;
  const height = Math.max(band.top - band.bottom, EPS);
  const reactLevel = support ? near + R.reactAtr * atr : near - R.reactAtr * atr;
  const react2Level = support ? near + R.react2Atr * atr : near - R.react2Atr * atr;
  const failLevel = support ? far - R.failBufferAtr * atr : far + R.failBufferAtr * atr;

  const last = Math.min(candles.length - 1, touchIndex + R.horizonBars);
  let reactedAt: number | null = null;
  let reactedTwo = false;
  let failed = false;
  let deepest = 0;
  let favourable = 0;

  for (let j = touchIndex; j <= last; j++) {
    const k = candles[j];
    const failedNow = support ? k.close <= failLevel : k.close >= failLevel;
    if (failedNow) {
      failed = reactedAt === null;
      deepest = Math.max(deepest, depthOf(k, near, support));
      break;
    }
    deepest = Math.max(deepest, reactedAt === null ? depthOf(k, near, support) : 0);
    if (j === touchIndex) continue;
    const reach = support ? k.high - near : near - k.low;
    favourable = Math.max(favourable, reach);
    if (reactedAt === null && (support ? k.high >= reactLevel : k.low <= reactLevel)) {
      reactedAt = j;
    }
    if (support ? k.high >= react2Level : k.low <= react2Level) reactedTwo = reactedTwo || reactedAt !== null;
  }

  if (!failed && reactedAt === null && last < touchIndex + R.horizonBars) return null;
  const outcome: ReactionOutcome = failed ? 'fail' : reactedAt !== null ? 'react' : 'timeout';
  return {
    outcome,
    reactedTwo: outcome === 'react' && reactedTwo,
    penetration: Math.max(0, deepest / height),
    mfeAtr: Math.max(0, favourable / atr),
    barsToReact: reactedAt === null ? null : reactedAt - touchIndex,
  };
}

function depthOf(k: Candle, near: number, support: boolean): number {
  return support ? near - k.low : k.high - near;
}

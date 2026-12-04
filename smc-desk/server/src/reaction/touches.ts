import { analyze } from '../analysis/engine.js';
import { createHtfTrendTracker, sessionAt } from '../backtest.js';
import type { Candle, HtfAlign, LocationBucket, ObScoreBucket, TF, Trend, TouchFeatures, ZoneSide, ZoneTouch } from '../types.js';
import { HTF, TF_SECONDS } from '../types.js';
import { adrBucketAt, groupDays } from './adr.js';
import { labelTouch } from './outcome.js';
import { REACTION_RULES as R } from './rules.js';
import { collectZones, confluenceBucket, countNeighbours, type ZoneSpec } from './zones.js';

/** First bars used to warm the engine, same as the backtester. */
const WARMUP = 120;

export interface ReplayOptions {
  htfCandles?: readonly Candle[];
  /** called after each analysis step with progress 0–1 */
  onStep?: (progress: number) => void;
}

interface ActiveSet {
  zones: ZoneSpec[];
  atr: number;
  eq: number | null;
}

export function htfAlign(side: ZoneSide, trend: Trend | null | undefined): HtfAlign {
  if (!trend || trend === 'neutral') return 'none';
  return (side === 'support') === (trend === 'bull') ? 'with' : 'against';
}

export function locationOf(mid: number, eq: number | null): LocationBucket {
  if (eq === null) return 'none';
  return mid < eq ? 'discount' : 'premium';
}

export function obScoreBucket(score: number | null): ObScoreBucket {
  if (score === null) return 'na';
  if (score <= 2) return 'low';
  return score === 3 ? 'mid' : 'high';
}

const overlaps = (k: Candle, z: ZoneSpec) => k.low <= z.top && k.high >= z.bottom;

/**
 * Replay history bar by bar. The zone set is refreshed from `analyze()` on closed
 * bars only; a touch on bar j uses the set known after bar j-1, so nothing leaks
 * from the future. A touch is a bar entering a band that the previous bar did not
 * overlap; the side comes from where that previous bar sat.
 */
export async function replayTouches(
  candles: readonly Candle[],
  symbol: string,
  tf: TF,
  options: ReplayOptions = {},
): Promise<ZoneTouch[]> {
  const n = candles.length;
  if (n < WARMUP + R.horizonBars) return [];
  const sec = TF_SECONDS[tf];
  const htf = options.htfCandles?.length ? HTF[tf] : null;
  const htfTrendAt = createHtfTrendTracker(options.htfCandles, htf, symbol);
  const days = groupDays(candles);
  const seen = new Map<string, number>();
  const touches: ZoneTouch[] = [];
  let active: ActiveSet | null = null;

  for (let j = WARMUP + 1; j < n; j++) {
    const i = j - 1;
    if ((i - WARMUP) % R.replayStep === 0) {
      const a = analyze(candles.slice(Math.max(0, i - R.window + 1), i + 1), {
        symbol,
        tf,
        htf,
        htfTrend: htfTrendAt(candles[i].time + sec),
      });
      active = { zones: collectZones(a), atr: a.atr, eq: a.range?.eq ?? null };
      options.onStep?.(j / n);
      await new Promise((r) => setImmediate(r));
    }
    if (!active || !(active.atr > 0)) continue;

    const bar = candles[j];
    const prev = candles[i];
    for (const z of active.zones) {
      if (!overlaps(bar, z) || overlaps(prev, z)) continue;
      const side: ZoneSide = prev.low > z.top ? 'support' : 'resistance';
      const touchNo = seen.get(z.key) ?? 0;
      seen.set(z.key, touchNo + 1);
      const label = labelTouch(candles, j, z, side, active.atr);
      if (!label) continue;
      const features: TouchFeatures = {
        htf: htfAlign(side, htfTrendAt(bar.time + sec)),
        location: locationOf((z.top + z.bottom) / 2, active.eq),
        session: sessionAt(bar.time),
        touchNo: touchNo === 0 ? 'first' : 'repeat',
        obScore: obScoreBucket(z.obScore),
        adr: adrBucketAt(candles, days, j),
        confluence: confluenceBucket(countNeighbours(z, active.zones, active.atr)),
      };
      touches.push({
        time: bar.time,
        group: z.group,
        kind: z.kind,
        side,
        outcome: label.outcome,
        reactedTwo: label.reactedTwo,
        sweepReverse: label.outcome === 'react' && z.group !== 'ob' && z.group !== 'fvg' && label.penetration > 1,
        penetration: label.penetration,
        mfeAtr: label.mfeAtr,
        barsToReact: label.barsToReact,
        features,
      });
    }
  }
  return touches;
}

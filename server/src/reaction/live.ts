import { sessionAt } from '../backtest.js';
import type { Analysis, Candle, ReactionBrief, ReactionModel, ReactionZone, TouchFeatures, ZoneSide } from '../types.js';
import { TF_SECONDS } from '../types.js';
import { adrBucket, adrState, groupDays, reachProbability, type DayRange } from './adr.js';
import { cellFor, scoreTouch } from './model.js';
import { REACTION_RULES as R } from './rules.js';
import { htfAlign, locationOf, obScoreBucket } from './touches.js';
import { bandGap, collectZones, confluenceBucket, countNeighbours, type ZoneSpec } from './zones.js';

/** Zones shown on each side of price. */
const ZONES_PER_SIDE = 3;

interface Scored extends ReactionZone {
  /** sort key for picking the strongest member of a cluster */
  strength: number;
}

function scoreZone(
  z: ZoneSpec,
  side: ZoneSide,
  distanceAtr: number,
  a: Analysis,
  all: readonly ZoneSpec[],
  model: ReactionModel,
  adrUsed: number | null,
  nextBarTime: number,
): Scored {
  const features: TouchFeatures = {
    htf: htfAlign(side, a.htfTrend),
    location: locationOf((z.top + z.bottom) / 2, a.range?.eq ?? null),
    session: sessionAt(nextBarTime),
    touchNo: 'first',
    obScore: obScoreBucket(z.obScore),
    adr: adrUsed === null ? 'na' : adrBucket(adrUsed),
    confluence: confluenceBucket(countNeighbours(z, all, a.atr)),
  };
  const { cell, basis } = cellFor(model, z.kind, z.group, side);
  const validated = model.validation.validated;
  const probability = cell ? scoreTouch(model, { kind: z.kind, group: z.group, side, features }, validated) : null;
  return {
    id: z.key,
    side,
    group: z.group,
    kinds: [z.kind],
    top: z.top,
    bottom: z.bottom,
    distanceAtr,
    probability,
    low: cell?.low ?? null,
    high: cell?.high ?? null,
    n: cell?.n ?? 0,
    basis,
    adjusted: validated && probability !== null,
    reach: null,
    depthMedian: cell?.depthMedian ?? null,
    runMedian: cell?.runMedian ?? null,
    members: 1,
    strength: probability ?? -1,
  };
}

/** Merge zones whose bands overlap or sit within the cluster gap; the strongest member speaks for the cluster. */
function cluster(sorted: readonly Scored[], atr: number): Scored[] {
  const gap = R.clusterGapAtr * atr;
  const out: Scored[] = [];
  for (const z of sorted) {
    const fits = (c: Scored) => {
      const height = Math.max(c.top, z.top) - Math.min(c.bottom, z.bottom);
      return height <= Math.max(R.maxClusterAtr * atr, c.top - c.bottom, z.top - z.bottom);
    };
    const host = out.find((c) => bandGap(c, z) <= gap && fits(c));
    if (!host) {
      out.push(z);
      continue;
    }
    const lead = z.strength > host.strength ? z : host;
    out[out.indexOf(host)] = {
      ...lead,
      top: Math.max(host.top, z.top),
      bottom: Math.min(host.bottom, z.bottom),
      distanceAtr: Math.min(host.distanceAtr, z.distanceAtr),
      kinds: [...new Set([...host.kinds, ...z.kinds])],
      members: host.members + z.members,
    };
  }
  return out;
}

function withReach(z: Scored, days: readonly DayRange[], adr: ReturnType<typeof adrState>): Scored {
  if (!adr) return z;
  const edge = z.side === 'support' ? z.top : z.bottom;
  return { ...z, reach: reachProbability(days, adr.todayHigh, adr.todayLow, edge) };
}

/**
 * Rank the zones around price by how often this market reacted at zones of the
 * same kind. `candles` are the closed candles the analysis was built from.
 */
export function buildBrief(a: Analysis, model: ReactionModel, candles: readonly Candle[]): ReactionBrief | null {
  if (!(a.atr > 0) || candles.length === 0) return null;
  const price = a.lastClose;
  const adr = adrState(candles);
  const days = groupDays(candles);
  const zones = collectZones(a);
  const nextBarTime = a.lastTime + TF_SECONDS[a.tf];

  const scored: Scored[] = [];
  for (const z of zones) {
    if (price >= z.bottom && price <= z.top) continue;
    const side: ZoneSide = z.top < price ? 'support' : 'resistance';
    const distanceAtr = (side === 'support' ? price - z.top : z.bottom - price) / a.atr;
    if (distanceAtr > R.maxZoneDistanceAtr) continue;
    scored.push(scoreZone(z, side, distanceAtr, a, zones, model, adr?.used ?? null, nextBarTime));
  }

  const pick = (side: ZoneSide) =>
    cluster(
      scored.filter((z) => z.side === side).sort((x, y) => x.distanceAtr - y.distanceAtr),
      a.atr,
    )
      .sort((x, y) => x.distanceAtr - y.distanceAtr)
      .slice(0, ZONES_PER_SIDE)
      .map((z) => {
        const { strength: _strength, ...zone } = withReach(z, days, adr);
        return zone;
      });

  return {
    price,
    atr: a.atr,
    time: a.lastTime,
    above: pick('resistance'),
    below: pick('support'),
    adr,
    validated: model.validation.validated,
    touches: model.touches,
    builtAt: model.builtAt,
  };
}

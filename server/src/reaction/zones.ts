import type { Analysis, ConfluenceBucket, ZoneGroup } from '../types.js';
import { REACTION_RULES as R } from './rules.js';

/** One price band the study follows. Levels become a thin band around the price. */
export interface ZoneSpec {
  key: string;
  group: ZoneGroup;
  kind: string;
  top: number;
  bottom: number;
  /** order-block quality score, null for other groups */
  obScore: number | null;
}

/** Everything in an analysis that can act as support or resistance, unmitigated only. */
export function collectZones(a: Analysis): ZoneSpec[] {
  const half = R.levelBandAtr * a.atr;
  const zones: ZoneSpec[] = [];
  const level = (key: string, group: ZoneGroup, kind: string, price: number) =>
    zones.push({ key, group, kind, top: price + half, bottom: price - half, obScore: null });

  for (const ob of a.orderBlocks) {
    if (!ob.mitigated) zones.push({ key: ob.id, group: 'ob', kind: 'OB', top: ob.top, bottom: ob.bottom, obScore: ob.score });
  }
  for (const f of a.fvgs) {
    if (!f.mitigated) zones.push({ key: f.id, group: 'fvg', kind: 'FVG', top: f.top, bottom: f.bottom, obScore: null });
  }
  for (const b of a.breakers) {
    zones.push({ key: b.id, group: 'breaker', kind: 'BRK', top: b.top, bottom: b.bottom, obScore: null });
  }
  if (a.ote) {
    zones.push({
      key: `ote:${a.ote.fromTime}:${a.ote.dir}`,
      group: 'ote',
      kind: 'OTE',
      top: a.ote.top,
      bottom: a.ote.bottom,
      obScore: null,
    });
  }
  for (const l of a.liquidity) {
    if (!l.swept) level(l.id, 'liquidity', l.kind, l.price);
  }
  if (a.asia) {
    level(`asia:${a.asia.start}:H`, 'asia', 'ASIA_H', a.asia.high);
    level(`asia:${a.asia.start}:L`, 'asia', 'ASIA_L', a.asia.low);
  }
  for (const k of a.levels) level(`lvl:${k.kind}:${k.price}`, 'level', k.kind, k.price);
  return zones.filter((z) => z.top > z.bottom);
}

/** Gap between two bands, 0 when they overlap. */
export function bandGap(a: { top: number; bottom: number }, b: { top: number; bottom: number }): number {
  return Math.max(0, a.bottom - b.top, b.bottom - a.top);
}

/** How many other zones sit within the cluster gap of this one. */
export function countNeighbours(zone: ZoneSpec, all: readonly ZoneSpec[], atr: number): number {
  const reach = R.clusterGapAtr * atr;
  return all.filter((o) => o.key !== zone.key && bandGap(zone, o) <= reach).length;
}

export function confluenceBucket(neighbours: number): ConfluenceBucket {
  if (neighbours <= 0) return 'c0';
  return neighbours === 1 ? 'c1' : 'c2plus';
}

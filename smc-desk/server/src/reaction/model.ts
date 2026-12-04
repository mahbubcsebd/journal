import type { RateCell, ReactionModel, TF, TouchFeatures, ZoneGroup, ZoneSide, ZoneTouch } from '../types.js';
import { REACTION_RULES as R } from './rules.js';

export type FittedModel = Omit<ReactionModel, 'validation'>;

const P_MIN = 0.01;
const P_MAX = 0.99;
const Z95 = 1.96;

const clampP = (p: number) => Math.min(P_MAX, Math.max(P_MIN, p));
export const logit = (p: number) => Math.log(clampP(p) / (1 - clampP(p)));
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Wilson 95% interval for k successes in n trials. */
export function wilson(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 1];
  const p = k / n;
  const z2 = Z95 * Z95;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Pull a small sample toward its parent's rate. */
export const shrink = (reactions: number, n: number, parent: number) => (reactions + R.shrinkK * parent) / (n + R.shrinkK);

export function buildCell(list: readonly ZoneTouch[], parentRate: number | null): RateCell {
  const n = list.length;
  const reactions = list.filter((t) => t.outcome === 'react').length;
  const raw = n ? reactions / n : 0;
  const [low, high] = wilson(reactions, n);
  return {
    n,
    reactions,
    rate: parentRate === null ? raw : shrink(reactions, n, parentRate),
    low,
    high,
    reactedTwo: list.filter((t) => t.reactedTwo).length,
    sweepReverse: list.filter((t) => t.sweepReverse).length,
    depthMedian: median(list.map((t) => t.penetration)),
    runMedian: median(list.filter((t) => t.outcome === 'react').map((t) => t.mfeAtr)),
  };
}

export const groupKey = (group: ZoneGroup, side: ZoneSide) => `${group}:${side}`;
export const kindKey = (kind: string, side: ZoneSide) => `${kind}:${side}`;

/** Lift keys of a touch. Buckets that mean "unknown" carry no lift. */
export function featureKeys(f: TouchFeatures): string[] {
  const keys: string[] = [
    `htf:${f.htf}`,
    `location:${f.location}`,
    `session:${f.session}`,
    `touchNo:${f.touchNo}`,
    `obScore:${f.obScore}`,
    `adr:${f.adr}`,
    `confluence:${f.confluence}`,
  ];
  return keys.filter((k) => !k.endsWith(':none') && !k.endsWith(':na'));
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = keyOf(item);
    const bucket = out.get(k);
    if (bucket) bucket.push(item);
    else out.set(k, [item]);
  }
  return out;
}

type RateTables = Pick<FittedModel, 'overall' | 'groups' | 'kinds'>;

/** Rate of the kind the touch belongs to, falling back to its group and then the whole sample. */
export function baseRate(tables: RateTables, kind: string, group: ZoneGroup, side: ZoneSide): number {
  return (tables.kinds[kindKey(kind, side)] ?? tables.groups[groupKey(group, side)] ?? tables.overall).rate;
}

/**
 * Fit rates per group and kind, then one log-odds lift per feature bucket measured
 * against what the kind rate already predicts, so a feature that merely tags a
 * strong kind earns no lift.
 */
export function fitModel(
  touches: readonly ZoneTouch[],
  meta: { symbol: string; tf: TF; from: number; to: number; version: number; builtAt: number },
): FittedModel {
  const overall = buildCell(touches, null);
  const groups: Record<string, RateCell> = {};
  const kinds: Record<string, RateCell> = {};
  for (const [key, list] of groupBy(touches, (t) => groupKey(t.group, t.side))) groups[key] = buildCell(list, overall.rate);
  for (const [key, list] of groupBy(touches, (t) => kindKey(t.kind, t.side))) {
    const parent = groups[groupKey(list[0].group, list[0].side)].rate;
    kinds[key] = buildCell(list, parent);
  }
  const tables: RateTables = { overall, groups, kinds };

  const expected = touches.map((t) => baseRate(tables, t.kind, t.group, t.side));
  const buckets = new Map<string, { n: number; hits: number; exp: number }>();
  touches.forEach((t, i) => {
    for (const key of featureKeys(t.features)) {
      const b = buckets.get(key) ?? { n: 0, hits: 0, exp: 0 };
      buckets.set(key, { n: b.n + 1, hits: b.hits + (t.outcome === 'react' ? 1 : 0), exp: b.exp + expected[i] });
    }
  });
  const lifts: Record<string, number> = {};
  for (const [key, b] of buckets) {
    const meanExpected = b.exp / b.n;
    lifts[key] = R.liftDamp * (logit(shrink(b.hits, b.n, meanExpected)) - logit(meanExpected));
  }

  return { ...meta, touches: touches.length, overall, groups, kinds, lifts };
}

export function scoreTouch(
  model: Pick<FittedModel, 'overall' | 'groups' | 'kinds' | 'lifts'>,
  touch: Pick<ZoneTouch, 'kind' | 'group' | 'side' | 'features'>,
  useLifts: boolean,
): number {
  const base = baseRate(model, touch.kind, touch.group, touch.side);
  if (!useLifts) return base;
  const lift = featureKeys(touch.features).reduce((sum, key) => sum + (model.lifts[key] ?? 0), 0);
  return sigmoid(logit(base) + lift);
}

/** Best available cell for a kind: its own when sampled enough, else its group's. */
export function cellFor(
  model: Pick<FittedModel, 'overall' | 'groups' | 'kinds'>,
  kind: string,
  group: ZoneGroup,
  side: ZoneSide,
): { cell: RateCell | null; basis: 'kind' | 'group' | 'none' } {
  const own = model.kinds[kindKey(kind, side)];
  if (own && own.n >= R.minSample) return { cell: own, basis: 'kind' };
  const parent = model.groups[groupKey(group, side)];
  if (parent && parent.n >= R.minSample) return { cell: parent, basis: 'group' };
  return { cell: null, basis: 'none' };
}

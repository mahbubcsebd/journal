import type { Candle, Dir, InducementLevel } from '../types.js';

export interface ObForInducement {
  id: string;
  dir: Dir;
  top: number;
  bottom: number;
  index: number;
  createdIndex: number;
  mitigated: boolean;
  mitigatedIndex: number;
}

interface MinorSwing {
  index: number;
  confirm: number;
  kind: 'high' | 'low';
  price: number;
}

function findMinorSwings(c: readonly Candle[], len: number): MinorSwing[] {
  const res: MinorSwing[] = [];
  for (let i = len; i < c.length - len; i++) {
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= len; k++) {
      if (c[i].high <= c[i - k].high || c[i].high < c[i + k].high) isHigh = false;
      if (c[i].low >= c[i - k].low || c[i].low > c[i + k].low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) res.push({ index: i, confirm: i + len, kind: 'high', price: c[i].high });
    if (isLow) res.push({ index: i, confirm: i + len, kind: 'low', price: c[i].low });
  }
  return res;
}

/**
 * Finds internal minor swing liquidity (inducement / IDM) resting ahead of valid Order Blocks.
 * For a bullish OB, looks for the nearest minor swing low above `ob.top`; for bearish, the nearest minor swing high below `ob.bottom`.
 */
export function findInducements(
  candles: readonly Candle[],
  obs: readonly ObForInducement[],
  swingLen = 2,
): InducementLevel[] {
  const n = candles.length;
  if (n < swingLen * 2 + 1 || obs.length === 0) return [];

  const minor = findMinorSwings(candles, swingLen);
  const result: InducementLevel[] = [];

  for (const ob of obs) {
    const startIdx = Math.max(ob.index + 1, ob.createdIndex);
    const pool = minor.filter((s) => {
      if (s.index <= ob.index || s.confirm < startIdx || s.confirm >= n) return false;
      return ob.dir === 'bull' ? s.kind === 'low' && s.price > ob.top : s.kind === 'high' && s.price < ob.bottom;
    });
    if (pool.length === 0) continue;

    // Nearest minor swing resting right ahead of the OB acts as the primary retail inducement trap.
    const chosen = [...pool].sort((a, b) =>
      ob.dir === 'bull' ? a.price - b.price : b.price - a.price,
    )[0];

    let swept = false;
    let sweptTime: number | undefined;
    for (let j = chosen.confirm + 1; j < n; j++) {
      const taken = ob.dir === 'bull' ? candles[j].low < chosen.price : candles[j].high > chosen.price;
      if (taken) {
        swept = true;
        sweptTime = candles[j].time;
        break;
      }
    }

    result.push({
      id: `idm-${ob.id}`,
      obId: ob.id,
      dir: ob.dir,
      price: chosen.price,
      fromTime: candles[chosen.index].time,
      swept,
      ...(sweptTime !== undefined ? { sweptTime } : {}),
    });
  }

  return result;
}

/** True when the setup's order block already had its internal inducement swept. */
export function isInducementSweptForOb(inducements: readonly InducementLevel[], obId: string): boolean {
  return inducements.some((x) => x.obId === obId && x.swept);
}


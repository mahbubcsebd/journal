import type { Candle, SmtSignal } from '../types.js';

export interface SmtPairSpec {
  peer: string;
  inverse: boolean;
}

export const SMT_PAIRS: Record<string, SmtPairSpec> = {
  EURUSD: { peer: 'GBPUSD', inverse: false },
  GBPUSD: { peer: 'EURUSD', inverse: false },
  XAUUSD: { peer: 'DXY', inverse: true },
};

export function smtPeerFor(symbol: string): SmtPairSpec | null {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (SMT_PAIRS[clean]) return SMT_PAIRS[clean];
  for (const [base, spec] of Object.entries(SMT_PAIRS)) {
    if (clean.startsWith(base)) return spec;
  }
  return null;
}

interface Pivot {
  index: number;
  time: number;
  price: number;
}

function confirmedPivots(c: readonly Candle[], len: number, kind: 'high' | 'low'): Pivot[] {
  const out: Pivot[] = [];
  const start = Math.max(len, c.length - 120);
  for (let i = start; i < c.length - len; i++) {
    let ok = true;
    for (let k = 1; k <= len; k++) {
      if (kind === 'high') {
        if (c[i].high <= c[i - k].high || c[i].high < c[i + k].high) {
          ok = false;
          break;
        }
      } else if (c[i].low >= c[i - k].low || c[i].low > c[i + k].low) {
        ok = false;
        break;
      }
    }
    if (ok) out.push({ index: i, time: c[i].time, price: kind === 'high' ? c[i].high : c[i].low });
  }
  return out;
}

function peerExtremeNear(
  peer: readonly Candle[],
  targetTime: number,
  maxDeltaSec: number,
  mode: 'high' | 'low',
): number | null {
  let extreme: number | null = null;
  for (const bar of peer) {
    if (bar.time < targetTime - maxDeltaSec) continue;
    if (bar.time > targetTime + maxDeltaSec) break;
    const v = mode === 'high' ? bar.high : bar.low;
    if (extreme === null || (mode === 'high' ? v > extreme : v < extreme)) extreme = v;
  }
  return extreme;
}

/**
 * Pure ICT SMT (Smart Money Technique) divergence detector.
 * Zero look-ahead: peer candles are truncated to primary's latest timestamp before matching pivots.
 */
export function findSmtDivergence(
  primaryCandles: readonly Candle[],
  peerCandles: readonly Candle[],
  spec: SmtPairSpec,
  tfSec: number,
  swingLen = 5,
): SmtSignal | null {
  if (primaryCandles.length < swingLen * 4 || peerCandles.length < swingLen * 2) return null;

  const cutoff = primaryCandles[primaryCandles.length - 1].time;
  const peer = peerCandles.filter((c) => c.time <= cutoff);
  if (peer.length === 0) return null;

  const tol = Math.max(tfSec * 2, 1);
  const lows = confirmedPivots(primaryCandles, swingLen, 'low');
  const highs = confirmedPivots(primaryCandles, swingLen, 'high');

  let bull: SmtSignal | null = null;
  if (lows.length >= 2) {
    const l1 = lows[lows.length - 2];
    const l2 = lows[lows.length - 1];
    const mode = spec.inverse ? 'high' : 'low';
    const p1 = peerExtremeNear(peer, l1.time, tol, mode);
    const p2 = peerExtremeNear(peer, l2.time, tol, mode);
    if (p1 !== null && p2 !== null) {
      const diverged = spec.inverse
        ? (l2.price < l1.price && p2 < p1) || (l2.price > l1.price && p2 > p1)
        : (l2.price < l1.price && p2 > p1) || (l2.price > l1.price && p2 < p1);
      if (diverged) {
        bull = {
          dir: 'bull',
          peer: spec.peer,
          inverse: spec.inverse,
          time: l2.time,
          primaryFrom: l1.price,
          primaryTo: l2.price,
          peerFrom: p1,
          peerTo: p2,
        };
      }
    }
  }

  let bear: SmtSignal | null = null;
  if (highs.length >= 2) {
    const h1 = highs[highs.length - 2];
    const h2 = highs[highs.length - 1];
    const mode = spec.inverse ? 'low' : 'high';
    const p1 = peerExtremeNear(peer, h1.time, tol, mode);
    const p2 = peerExtremeNear(peer, h2.time, tol, mode);
    if (p1 !== null && p2 !== null) {
      const diverged = spec.inverse
        ? (h2.price > h1.price && p2 > p1) || (h2.price < h1.price && p2 < p1)
        : (h2.price > h1.price && p2 < p1) || (h2.price < h1.price && p2 > p1);
      if (diverged) {
        bear = {
          dir: 'bear',
          peer: spec.peer,
          inverse: spec.inverse,
          time: h2.time,
          primaryFrom: h1.price,
          primaryTo: h2.price,
          peerFrom: p1,
          peerTo: p2,
        };
      }
    }
  }

  if (bull && bear) return bull.time >= bear.time ? bull : bear;
  return bull ?? bear;
}


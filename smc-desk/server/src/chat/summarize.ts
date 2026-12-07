import type { Analysis } from '../types.js';
import { MAX_TOOL_RESULT_CHARS } from './config.js';

const MAX_ZONES = 6;
const MAX_EVENTS = 5;

const mid = (z: { top: number; bottom: number }) => (z.top + z.bottom) / 2;

function nearest<T extends { top: number; bottom: number }>(items: readonly T[], price: number, n: number): T[] {
  return [...items].sort((a, b) => Math.abs(mid(a) - price) - Math.abs(mid(b) - price)).slice(0, n);
}

/** Compact view of an analysis: only live (unmitigated) structure nearest to price. Keeps tool output small. */
export function summarizeAnalysis(a: Analysis) {
  const price = a.lastClose;
  return {
    symbol: a.symbol,
    tf: a.tf,
    lastClose: a.lastClose,
    lastTime: a.lastTime,
    atr: a.atr,
    trend: a.trend,
    // Secondary: the one-step-up timeframe for background/alignment only, never the headline.
    higherTimeframe: a.htf ? { tf: a.htf, trend: a.htfTrend } : null,
    dealingRange: a.range,
    ote: a.ote,
    setup: a.setup,
    setupNote: a.setup ? null : a.setupNote,
    orderBlocks: nearest(
      a.orderBlocks.filter((o) => !o.mitigated),
      price,
      MAX_ZONES,
    ).map((o) => ({ dir: o.dir, top: o.top, bottom: o.bottom, score: o.score, origin: o.origin })),
    fvgs: nearest(
      a.fvgs.filter((f) => !f.mitigated),
      price,
      MAX_ZONES,
    ).map((f) => ({ dir: f.dir, top: f.top, bottom: f.bottom })),
    liquidity: [...a.liquidity]
      .filter((l) => !l.swept)
      .sort((x, y) => Math.abs(x.price - price) - Math.abs(y.price - price))
      .slice(0, MAX_ZONES)
      .map((l) => ({ side: l.side, kind: l.kind, price: l.price })),
    recentStructure: a.events.slice(-MAX_EVENTS).map((e) => ({ type: e.type, dir: e.dir, price: e.price, time: e.time })),
    recentSweeps: a.sweeps.slice(-3),
    asia: a.asia,
    judas: a.judas,
    smt: a.smt,
    keyLevels: a.levels.slice(0, 8),
  };
}

/** Serialise a tool result and cut it to the size limit so one call cannot flood the context. */
export function toToolText(value: unknown, limit = MAX_TOOL_RESULT_CHARS): string {
  const text = JSON.stringify(value);
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}…[truncated ${text.length - limit} chars]`;
}

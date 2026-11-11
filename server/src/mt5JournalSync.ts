import { randomUUID } from 'node:crypto';
import type { JournalTrade, Mt5Deal, OpenPosition, TradeStatus } from './types.js';

/** Map broker-suffixed symbol (e.g. XAUUSDm) to the configured desk symbol when possible. */
export function normalizeSymbol(raw: string, knownSymbols: readonly string[]): string {
  const upper = raw.toUpperCase();
  const exact = knownSymbols.find((s) => s.toUpperCase() === upper);
  if (exact) return exact;
  const prefix = knownSymbols.find((s) => upper.startsWith(s.toUpperCase()));
  return prefix ?? upper;
}

function roundTo(val: number, decimals: number): number {
  const rounded = Number(val.toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Reconstruct fully closed MT5 positions from raw trade deals without mutating inputs.
 * Skips any position still present in `openPositions`, missing its entry/exit side in the
 * history window, or whose exited volume has not reached the entered volume.
 */
export function reconcileClosedPositions(
  deals: readonly Mt5Deal[],
  openPositions: readonly OpenPosition[],
  knownSymbols: readonly string[],
): JournalTrade[] {
  const openIds = new Set(openPositions.map((p) => p.ticket));
  const byPos = new Map<number, Mt5Deal[]>();

  for (const deal of deals) {
    if (deal.positionId <= 0 || openIds.has(deal.positionId)) continue;
    const list = byPos.get(deal.positionId);
    if (list) list.push(deal);
    else byPos.set(deal.positionId, [deal]);
  }

  const closed: JournalTrade[] = [];
  for (const [positionId, rawList] of byPos) {
    const list = [...rawList].sort((a, b) => a.time - b.time || a.ticket - b.ticket);
    const entries = list.filter((d) => d.entry === 0);
    const exits = list.filter((d) => d.entry === 1 || d.entry === 2 || d.entry === 3);
    if (entries.length === 0 || exits.length === 0) continue;

    const inVol = entries.reduce((sum, d) => sum + d.volume, 0);
    const outVol = exits.reduce((sum, d) => sum + d.volume, 0);
    if (inVol <= 0 || outVol + 1e-4 < inVol) continue;

    const first = entries[0];
    const lastExit = exits[exits.length - 1];
    const entry = roundTo(
      entries.reduce((sum, d) => sum + d.price * d.volume, 0) / inVol,
      first.digits,
    );
    const exitPrice = roundTo(
      exits.reduce((sum, d) => sum + d.price * d.volume, 0) / outVol,
      first.digits,
    );
    const pnlUsd = roundTo(
      list.reduce((sum, d) => sum + d.profit + d.commission + d.swap, 0),
      2,
    );
    const status: TradeStatus = pnlUsd > 0 ? 'won' : pnlUsd < 0 ? 'lost' : 'closed';
    const note = (lastExit.comment || first.comment || '').slice(0, 2000);

    closed.push({
      id: randomUUID(),
      externalId: `mt5:${positionId}`,
      source: 'mt5',
      symbol: normalizeSymbol(first.symbol, knownSymbols),
      tf: 'M15',
      dir: first.side === 'buy' ? 'bull' : 'bear',
      grade: null,
      entry,
      stop: entry,
      target: exitPrice,
      rr: 0,
      digits: first.digits,
      createdAt: first.time,
      filledAt: first.time,
      closedAt: lastExit.time,
      status,
      emotion: 'calm',
      note,
      pnlUsd,
      volume: roundTo(inVol, 4),
      exitPrice,
    });
  }

  return closed.sort((a, b) => (b.closedAt ?? b.createdAt) - (a.closedAt ?? a.createdAt));
}


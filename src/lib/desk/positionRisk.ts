import type { Dir, OpenPosition, SymbolInfo } from "./types";

/**
 * Risk checks for trades: money at risk on open positions, and the pre-trade
 * checklist (trend, confirmation, lot size, news, spread).
 */

/** Money lost per 1.0 lot when price moves from `entry` to `stop` (account in USD). */
export function lossPerLot(symbol: string, entry: number, stop: number, info?: SymbolInfo | null): { perLot: number; exact: boolean } {
  const slDist = Math.abs(entry - stop);
  if (info && info.tradeTickSize > 0 && info.tradeTickValue > 0) {
    return { perLot: (slDist / info.tradeTickSize) * info.tradeTickValue, exact: true };
  }
  const s = symbol.toUpperCase();
  const contract = s.startsWith("XAU") ? 100 : s.startsWith("XAG") ? 5000 : s.startsWith("BTC") || s.startsWith("ETH") ? 1 : 100000;
  const quote = s.slice(3, 6);
  const base = s.slice(0, 3);
  if (quote === "USD") return { perLot: slDist * contract, exact: true };
  if (base === "USD") return { perLot: (slDist * contract) / entry, exact: true };
  return { perLot: slDist * contract, exact: false };
}

export interface PositionRisk {
  ticket: number;
  /** money lost if the stop is hit; <= 0 when the stop locks in profit; null = no stop */
  risk: number | null;
  /** share of the balance, 0.059 = 5.9% */
  pct: number | null;
  over: boolean;
  exact: boolean;
}

/** Below this the stop is treated as missing (MT5 sends 0). */
const NO_STOP = 0;

export function positionRisk(p: OpenPosition, balance: number, limit: number, info?: SymbolInfo | null): PositionRisk {
  if (p.sl === null || p.sl <= NO_STOP) return { ticket: p.ticket, risk: null, pct: null, over: true, exact: true };
  const { perLot, exact } = lossPerLot(p.symbol, p.priceOpen, p.sl, info);
  const losing = p.dir === "bull" ? p.sl < p.priceOpen : p.sl > p.priceOpen;
  const risk = (losing ? 1 : -1) * perLot * p.volume;
  return { ticket: p.ticket, risk, pct: balance > 0 ? risk / balance : null, over: risk > limit * 1.001, exact };
}

export type PreTradeKey = "trend" | "confirm" | "lot" | "news" | "spread";

/** A spread above this share of the stop distance eats too much of the trade. */
export const MAX_SPREAD_SHARE = 0.1;

/** Spread as a share of the stop distance; null when either is unknown. */
export function spreadShare(spread: number | null, entry: number, stop: number): number | null {
  const risk = Math.abs(entry - stop);
  return spread !== null && spread > 0 && risk > 0 ? spread / risk : null;
}

export interface PreTradeItem {
  key: PreTradeKey;
  ok: boolean;
}

export interface PreTradeInput {
  trend: Dir | "neutral";
  htfTrend: Dir | "neutral" | null;
  setupDir: Dir;
  /** entry mode is Confirm and a confirmation candle has closed in the zone */
  confirmed: boolean;
  /** an open position on this market risks more than the limit or has no stop */
  overRisk: boolean;
  /** high-impact news within the window */
  newsNear: boolean;
  /** from `spreadShare`; the check is left out while unknown */
  spreadShare?: number | null;
  /** H4 + H1 + M15 all agree with the setup (D.A.T); when given it replaces the chart/HTF trend test */
  mtfAligned?: boolean;
}

export function preTradeChecks(i: PreTradeInput): PreTradeItem[] {
  const trendOk = i.trend === i.setupDir && (i.htfTrend === null || i.htfTrend === i.setupDir);
  return [
    { key: "trend", ok: i.mtfAligned ?? trendOk },
    { key: "confirm", ok: i.confirmed },
    { key: "lot", ok: !i.overRisk },
    { key: "news", ok: !i.newsNear },
    ...(typeof i.spreadShare === "number" ? [{ key: "spread" as const, ok: i.spreadShare <= MAX_SPREAD_SHARE }] : []),
  ];
}

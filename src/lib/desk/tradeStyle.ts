import type { TF } from "./types";

/**
 * How long a trade is held. The style picks the plan timeframe (setup, lines, alerts)
 * and which strategies run: the breakouts were backtested on M15, so they only show in intraday.
 * Scalping on gold fights the spread: a few-point target loses a big share of it on every trade.
 */
export type TradeStyle = "scalping" | "intraday" | "swing";
export const TRADE_STYLES: readonly TradeStyle[] = ["scalping", "intraday", "swing"];

export const STYLE_PLAN_TF: Record<TradeStyle, TF> = { scalping: "M5", intraday: "M15", swing: "H4" };

/**
 * No style's SMC setup has an edge on real XAUUSD data (SMC limit M15 −7.6R; the
 * sniper 3-core filter was tested on real MT5 data 2026-12-04 and still had no
 * edge — M15 0/7, −7R — and no confluence was consistent across timeframes), so
 * every SMC setup keeps the "Not proven yet" chip and we do not tune it further.
 * Only the London breakout is proven (positive M5/M15/H1). The New York breakout
 * is unproven (H1 −8.4R).
 */
export const STYLE_PROVEN: Record<TradeStyle, boolean> = { scalping: false, intraday: false, swing: false };

/**
 * London / New York breakouts. The London breakout is positive on M5/M15/H1, so it
 * runs in Scalping (M5) and Intraday (M15); Swing (H4) is above the breakout's ≤ H1
 * window and stays off. Switch the chart to H1 (unlock the plan) for the H1 breakout.
 */
export const STYLE_BREAKOUTS: Record<TradeStyle, boolean> = { scalping: true, intraday: true, swing: false };

export const isTradeStyle = (v: string): v is TradeStyle => (TRADE_STYLES as readonly string[]).includes(v);

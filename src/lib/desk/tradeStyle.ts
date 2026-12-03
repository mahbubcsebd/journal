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
 * No style's SMC setup has an edge on a gold backtest (XAUUSD M15 SMC limit −7.6R, H4 and M5 samples tiny),
 * so every SMC setup carries the "Not proven yet" chip. Only the London breakout is proven.
 */
export const STYLE_PROVEN: Record<TradeStyle, boolean> = { scalping: false, intraday: false, swing: false };

/** London / New York breakouts (tested on M15) */
export const STYLE_BREAKOUTS: Record<TradeStyle, boolean> = { scalping: false, intraday: true, swing: false };

export const isTradeStyle = (v: string): v is TradeStyle => (TRADE_STYLES as readonly string[]).includes(v);

import type { TF } from "./types";

/**
 * How long a trade is held. The style picks the plan timeframe (setup, lines, alerts)
 * and which strategies run: breakouts need H1 or lower, so they only show in intraday.
 * Scalping is left out on purpose: gold's spread eats most of a few-point target.
 */
export type TradeStyle = "intraday" | "swing";
export const TRADE_STYLES: readonly TradeStyle[] = ["intraday", "swing"];

export const STYLE_PLAN_TF: Record<TradeStyle, TF> = { intraday: "M15", swing: "H4" };

/** Swing has no backtest on gold yet: its setups carry the "Not proven yet" chip. */
export const STYLE_PROVEN: Record<TradeStyle, boolean> = { intraday: true, swing: false };

export const isTradeStyle = (v: string): v is TradeStyle => (TRADE_STYLES as readonly string[]).includes(v);

import { LineStyle, type IPriceLine, type ISeriesApi, type SeriesMarker, type Time, type UTCTimestamp } from "lightweight-charts";
import { COLORS } from "@/lib/desk/format";
import type { Layers } from "@/lib/desk/settings";
import type { Analysis, OpenPosition, PriceAlert } from "@/lib/desk/types";
import { matchesSymbol } from "@/lib/desk/useAccount";
import { PATTERN_LABEL } from "@/lib/desk/candlePatterns";
import type { PatternContext } from "@/lib/desk/dat";
import type { SessionBreakout } from "@/lib/desk/londonBreakout";

/**
 * Patterns at a zone are drawn in their direction's colour. Strong patterns away from
 * any zone are drawn grey: they are shown for learning, not for trading.
 */
function patternMarkers(patterns: readonly PatternContext[], firstTime: number, lastTime: number): SeriesMarker<Time>[] {
  return patterns
    .filter((p) => p.time >= firstTime && p.time <= lastTime && (p.atArea || p.strength === 3))
    .map((p) => {
      const bull = p.dir === "bull";
      const color = !p.atArea ? COLORS.mute : bull ? COLORS.jade : COLORS.coral;
      return {
        time: p.time as UTCTimestamp,
        position: bull ? "belowBar" : "aboveBar",
        shape: bull ? "arrowUp" : "arrowDown",
        size: p.atArea ? 1 : 0.6,
        color,
        text: p.factors.length >= 2 && p.atArea ? `${PATTERN_LABEL[p.kind]} ·${p.factors.length}` : PATTERN_LABEL[p.kind],
      } satisfies SeriesMarker<Time>;
    });
}

export function buildChartMarkers(
  analysis: Analysis | null,
  layers: Layers,
  firstTime: number,
  lastTime: number,
  patterns: readonly PatternContext[] = [],
): SeriesMarker<Time>[] {
  const marks: SeriesMarker<Time>[] = layers.patterns ? patternMarkers(patterns, firstTime, lastTime) : [];
  if (!analysis) return marks;

  if (layers.swings) {
    for (const sw of analysis.swings) {
      if (sw.time < firstTime || sw.time > lastTime) continue;
      marks.push({
        time: sw.time as UTCTimestamp,
        position: sw.kind === "high" ? "aboveBar" : "belowBar",
        shape: "circle",
        size: 0,
        color: COLORS.mute,
        text: sw.label,
      });
    }
  }
  if (layers.liquidity) {
    for (const sw of analysis.sweeps) {
      if (sw.time < firstTime || sw.time > lastTime) continue;
      marks.push({
        time: sw.time as UTCTimestamp,
        position: sw.side === "buy" ? "aboveBar" : "belowBar",
        shape: sw.side === "buy" ? "arrowDown" : "arrowUp",
        color: COLORS.gold,
        text: "Sweep",
      });
    }
  }
  const judas = analysis.judas;
  if (layers.sessions && judas && judas.time >= firstTime && judas.time <= lastTime) {
    marks.push({
      time: judas.time as UTCTimestamp,
      position: judas.side === "high" ? "aboveBar" : "belowBar",
      shape: judas.side === "high" ? "arrowDown" : "arrowUp",
      color: judas.dir === "bull" ? COLORS.jade : COLORS.coral,
      text: "Judas",
    });
  }
  marks.sort((a, b) => (a.time as number) - (b.time as number));
  return marks;
}

/** Entry is null while a confirmation entry is still waiting: no order to place yet. */
export interface SetupLines {
  entry: number | null;
  stop: number;
  target: number;
}

export function syncSetupLines(s: ISeriesApi<"Candlestick">, prev: IPriceLine[], lines: SetupLines | null): IPriceLine[] {
  for (const line of prev) s.removePriceLine(line);
  if (!lines) return [];
  const add = (price: number, title: string, color: string) =>
    s.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: LineStyle.LargeDashed, axisLabelVisible: true });
  const out = [add(lines.stop, "Stop", COLORS.coral), add(lines.target, "Target", COLORS.jade)];
  return lines.entry === null ? out : [add(lines.entry, "Entry", COLORS.ink), ...out];
}

const BREAKOUT_TAG = { london: "LB", ny: "NYB" } as const;

/** Session breakouts: trigger levels while waiting, the trade's lines while it runs. */
export function syncBreakoutLines(s: ISeriesApi<"Candlestick">, prev: IPriceLine[], reads: readonly SessionBreakout[]): IPriceLine[] {
  for (const line of prev) s.removePriceLine(line);
  const add = (price: number, title: string, color: string, lineStyle: LineStyle) =>
    s.createPriceLine({ price, title, color, lineWidth: 1, lineStyle, axisLabelVisible: true });
  return reads.flatMap((read) => {
    const tag = BREAKOUT_TAG[read.kind];
    if (read.status === "waiting") {
      return [add(read.high, `${tag} buy above`, COLORS.gold, LineStyle.Dotted), add(read.low, `${tag} sell below`, COLORS.gold, LineStyle.Dotted)];
    }
    if (read.status !== "open" || !read.trade) return [];
    const { entry, stop, target } = read.trade;
    return [
      add(entry, `${tag} entry`, COLORS.ink, LineStyle.LargeDashed),
      add(stop, `${tag} stop`, COLORS.coral, LineStyle.LargeDashed),
      add(target, `${tag} target`, COLORS.jade, LineStyle.LargeDashed),
    ];
  });
}

export function syncPositionLines(s: ISeriesApi<"Candlestick">, prev: IPriceLine[], positions: readonly OpenPosition[], symbol: string): IPriceLine[] {
  for (const line of prev) s.removePriceLine(line);
  const next: IPriceLine[] = [];
  for (const p of positions) {
    if (!matchesSymbol(p.symbol, symbol)) continue;
    const net = p.profit + p.swap;
    const sign = net >= 0 ? "+" : "";
    const side = p.dir === "bull" ? "BUY" : "SELL";
    const color = p.dir === "bull" ? COLORS.jade : COLORS.coral;
    next.push(
      s.createPriceLine({
        price: p.priceOpen,
        title: `${side} ${p.volume.toFixed(2)} (${sign}$${net.toFixed(2)})`,
        color,
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
      }),
    );
    if (p.sl !== null && p.sl > 0) {
      next.push(s.createPriceLine({ price: p.sl, title: `SL #${p.ticket}`, color: COLORS.coral, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true }));
    }
    if (p.tp !== null && p.tp > 0) {
      next.push(s.createPriceLine({ price: p.tp, title: `TP #${p.ticket}`, color: COLORS.jade, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true }));
    }
  }
  return next;
}

export function syncAlertLines(s: ISeriesApi<"Candlestick">, prev: IPriceLine[], alerts: readonly PriceAlert[], symbol: string): IPriceLine[] {
  for (const line of prev) s.removePriceLine(line);
  const next: IPriceLine[] = [];
  for (const a of alerts) {
    if (!a.active || a.targetPrice === null || a.symbol !== symbol) continue;
    next.push(
      s.createPriceLine({
        price: a.targetPrice,
        title: `Alert ${a.condition === "above" ? "↑" : "↓"}`,
        color: COLORS.gold,
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
      }),
    );
  }
  return next;
}


"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { COLORS, fmtClock, rgba } from "@/lib/format";
import type { Layers } from "@/lib/settings";
import type { Analysis, Candle, OpenPosition, PriceAlert, ReactionBrief } from "@/lib/types";
import { matchesSymbol } from "@/lib/useAccount";
import { SmcOverlay } from "./overlay";

export interface ChartHandle {
  /** `fit` moves the view to the latest candles; pass false to keep the current view. */
  setData(candles: Candle[], digits: number, fit?: boolean): void;
  update(candle: Candle): void;
  screenshot(): HTMLCanvasElement | null;
}

interface Props {
  ref: Ref<ChartHandle>;
  symbol: string;
  analysis: Analysis | null;
  reaction?: ReactionBrief | null;
  layers: Layers;
  minScore: number;
  selectedId: string | null;
  localTime: boolean;
  positions?: OpenPosition[];
  alerts?: PriceAlert[];
  onSelect(id: string | null): void;
}

const toBar = (c: Candle) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close });

export default function Chart({ ref, symbol, analysis, reaction, layers, minScore, selectedId, localTime, positions, alerts, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const overlay = useRef<SmcOverlay | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLines = useRef<IPriceLine[]>([]);
  const positionLines = useRef<IPriceLine[]>([]);
  const alertLines = useRef<IPriceLine[]>([]);
  const firstTime = useRef(0);
  const lastTime = useRef(0);
  // Latest props for chart callbacks that are registered once.
  const live = useRef({ analysis, layers, minScore, selectedId, onSelect });
  useEffect(() => {
    live.current = { analysis, layers, minScore, selectedId, onSelect };
  }, [analysis, layers, minScore, selectedId, onSelect]);

  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: COLORS.mute,
        fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif',
        fontSize: 12,
      },
      grid: {
        vertLines: { color: rgba(COLORS.line, 0.35) },
        horzLines: { color: rgba(COLORS.line, 0.35) },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: COLORS.mute, labelBackgroundColor: "#1b313b" },
        horzLine: { color: COLORS.mute, labelBackgroundColor: "#1b313b" },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 14 },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: COLORS.jade,
      downColor: COLORS.coral,
      wickUpColor: COLORS.jade,
      wickDownColor: COLORS.coral,
      borderVisible: false,
      priceLineColor: COLORS.mute,
      // Keep the selected zone on screen even when it is far from price.
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original();
        const { analysis: a, selectedId: id } = live.current;
        const zone = id ? a?.orderBlocks.find((o) => o.id === id) : null;
        if (!info?.priceRange || !zone) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(info.priceRange.minValue, zone.bottom),
            maxValue: Math.max(info.priceRange.maxValue, zone.top),
          },
        };
      },
    });
    const o = new SmcOverlay();
    s.attachPrimitive(o);

    // Tap a zone on the chart to open its explanation.
    c.subscribeClick((param) => {
      const { analysis: a, layers: l, minScore: min, selectedId: cur, onSelect: select } = live.current;
      if (!a || !param.point || !l.blocks) return;
      const price = s.coordinateToPrice(param.point.y);
      if (price === null) return;
      const time = typeof param.time === "number" ? param.time : Infinity;
      const hit = a.orderBlocks.find(
        (ob) =>
          (ob.score >= min || ob.id === cur) &&
          price <= ob.top &&
          price >= ob.bottom &&
          time >= ob.time &&
          (!ob.mitigated || time <= (ob.mitigatedTime ?? Infinity)),
      );
      select(hit ? hit.id : null);
    });

    chart.current = c;
    series.current = s;
    overlay.current = o;
    markers.current = createSeriesMarkers(s, []);
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      overlay.current = null;
      markers.current = null;
      priceLines.current = [];
    };
  }, []);

  // Axis and crosshair times in the viewer's zone or in server (UTC) time.
  useEffect(() => {
    chart.current?.applyOptions({
      localization: {
        timeFormatter: (t: Time) => fmtClock(t as number, localTime, { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }),
      },
      timeScale: {
        tickMarkFormatter: (t: Time, type: number) => {
          const n = t as number;
          if (type === 0) return fmtClock(n, localTime, { year: "numeric" });
          if (type === 1) return fmtClock(n, localTime, { month: "short" });
          if (type === 2) return fmtClock(n, localTime, { day: "numeric", month: "short" });
          return fmtClock(n, localTime, { hour: "numeric", minute: "2-digit" });
        },
      },
    });
  }, [localTime]);

  useImperativeHandle(ref, () => ({
    setData(candles, digits, fit = true) {
      const s = series.current;
      const c = chart.current;
      if (!s || !c || !candles.length) return;
      s.applyOptions({ priceFormat: { type: "price", precision: digits, minMove: 1 / 10 ** digits } });
      s.setData(candles.map(toBar));
      firstTime.current = candles[0].time;
      lastTime.current = candles[candles.length - 1].time;
      if (fit) {
        const bars = Math.max(40, Math.round((box.current?.clientWidth ?? 800) / 8));
        c.timeScale().setVisibleLogicalRange({ from: candles.length - bars, to: candles.length + 14 });
      }
    },
    update(candle) {
      if (!series.current || candle.time < lastTime.current) return;
      lastTime.current = candle.time;
      series.current.update(toBar(candle));
    },
    screenshot() {
      return chart.current?.takeScreenshot() ?? null;
    },
  }));

  useEffect(() => {
    const s = series.current;
    if (!s || !overlay.current || !markers.current) return;
    overlay.current.set({ analysis, reaction: reaction ?? null, layers, minScore, firstTime: firstTime.current, selectedId });
    chart.current?.priceScale("right").applyOptions({ autoScale: true });

    const marks: SeriesMarker<Time>[] = [];
    if (analysis) {
      if (layers.swings) {
        for (const sw of analysis.swings) {
          if (sw.time < firstTime.current || sw.time > lastTime.current) continue;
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
          if (sw.time < firstTime.current || sw.time > lastTime.current) continue;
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
      if (layers.sessions && judas && judas.time >= firstTime.current && judas.time <= lastTime.current) {
        marks.push({
          time: judas.time as UTCTimestamp,
          position: judas.side === "high" ? "aboveBar" : "belowBar",
          shape: judas.side === "high" ? "arrowDown" : "arrowUp",
          color: judas.dir === "bull" ? COLORS.jade : COLORS.coral,
          text: "Judas",
        });
      }
    }
    marks.sort((a, b) => (a.time as number) - (b.time as number));
    markers.current.setMarkers(marks);

    for (const line of priceLines.current) s.removePriceLine(line);
    priceLines.current = [];
    const setup = analysis?.setup;
    if (setup) {
      const add = (price: number, title: string, color: string) =>
        priceLines.current.push(
          s.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: LineStyle.LargeDashed, axisLabelVisible: true }),
        );
      add(setup.entry, "Entry", COLORS.ink);
      add(setup.stop, "Stop", COLORS.coral);
      add(setup.target, "Target", COLORS.jade);
    }
  }, [analysis, reaction, layers, minScore, selectedId]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    for (const line of positionLines.current) s.removePriceLine(line);
    positionLines.current = [];
    for (const p of positions ?? []) {
      if (!matchesSymbol(p.symbol, symbol)) continue;
      const net = p.profit + p.swap;
      const sign = net >= 0 ? "+" : "";
      const side = p.dir === "bull" ? "BUY" : "SELL";
      const color = p.dir === "bull" ? COLORS.jade : COLORS.coral;
      positionLines.current.push(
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
        positionLines.current.push(
          s.createPriceLine({
            price: p.sl,
            title: `SL #${p.ticket}`,
            color: COLORS.coral,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
          }),
        );
      }
      if (p.tp !== null && p.tp > 0) {
        positionLines.current.push(
          s.createPriceLine({
            price: p.tp,
            title: `TP #${p.ticket}`,
            color: COLORS.jade,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
          }),
        );
      }
    }
  }, [positions, symbol]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    for (const line of alertLines.current) s.removePriceLine(line);
    alertLines.current = [];
    for (const a of alerts ?? []) {
      if (!a.active || a.targetPrice === null || a.symbol !== symbol) continue;
      alertLines.current.push(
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
  }, [alerts, symbol]);

  return <div ref={box} className="absolute inset-0" />;
}

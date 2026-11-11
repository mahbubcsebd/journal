"use client";

import {
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  type LineData,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { COLORS, fmtR, fmtTime, rgba } from "@/lib/format";
import type { BacktestTrade } from "@/lib/types";

interface Props {
  trades: BacktestTrade[];
  from: number;
  localTime: boolean;
  label: string;
}

export default function EquityChart({ trades, from, localTime, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ r: number; time: number } | null>(null);

  const points = useMemo<LineData<UTCTimestamp>[]>(() => {
    if (trades.length === 0) return [];
    const baseTime = Math.min(from || trades[0].entryTime, trades[0].entryTime) - 60;
    const out: LineData<UTCTimestamp>[] = [{ time: baseTime as UTCTimestamp, value: 0 }];
    let equity = 0;
    let prevTime = baseTime;
    for (const tr of trades) {
      equity = Math.round((equity + tr.resultR) * 10000) / 10000;
      const t = Math.max(prevTime + 1, tr.exitTime);
      prevTime = t;
      out.push({ time: t as UTCTimestamp, value: equity });
    }
    return out;
  }, [trades, from]);

  const finalR = points.length ? points[points.length - 1].value : 0;

  useEffect(() => {
    const el = box.current;
    if (!el || points.length === 0) return;
    const up = finalR >= 0;

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: COLORS.mute,
        fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif',
        fontSize: 12,
        attributionLogo: false,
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
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      localization: {
        priceFormatter: (p: number) => `${p > 0 ? "+" : ""}${p.toFixed(2)} R`,
        timeFormatter: (t: number) => fmtTime(t, localTime),
      },
    });

    const line = chart.addSeries(LineSeries, {
      color: up ? COLORS.jade : COLORS.coral,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
    });
    line.setData(points);
    line.createPriceLine({
      price: 0,
      color: COLORS.line,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
    });
    chart.timeScale().fitContent();

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHover(null);
        return;
      }
      const d = param.seriesData.get(line) as LineData<UTCTimestamp> | undefined;
      if (!d || typeof d.value !== "number") {
        setHover(null);
        return;
      }
      setHover({ r: d.value, time: Number(param.time) });
    });

    return () => {
      setHover(null);
      chart.remove();
    };
  }, [points, finalR, localTime]);

  const active = hover ?? (points.length ? { r: finalR, time: Number(points[points.length - 1].time) } : null);

  return (
    <div className="relative">
      {active && (
        <div className="pointer-events-none mb-2 flex items-center justify-between text-[13px] tabular-nums">
          <span className="text-mute">{fmtTime(active.time, localTime)}</span>
          <span className={`font-semibold ${active.r >= 0 ? "text-jade" : "text-coral"}`}>{fmtR(active.r)}</span>
        </div>
      )}
      <div ref={box} role="img" aria-label={label} className="h-[220px] w-full" />
    </div>
  );
}

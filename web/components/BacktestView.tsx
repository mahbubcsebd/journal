"use client";

import { useState } from "react";
import { api, fmt, fmtR, fmtTime } from "@/lib/format";
import { useSettings, useT } from "@/lib/settings";
import { TIMEFRAMES, type BacktestResult, type BacktestTrade, type Grade, type TF } from "@/lib/types";
import { primaryClass, Segmented, Stat } from "./ui";

/** Running total of R after each trade, drawn as a line. */
function EquityCurve({ trades, label }: { trades: BacktestTrade[]; label: string }) {
  const points = [0];
  for (const tr of trades) points.push(points[points.length - 1] + tr.resultR);
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const W = 800;
  const H = 200;
  const x = (i: number) => (i / Math.max(1, points.length - 1)) * W;
  const y = (v: number) => H - 8 - ((v - min) / span) * (H - 16);
  const path = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = points[points.length - 1] >= 0;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-[200px] w-full" preserveAspectRatio="none">
      <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--color-line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      <path d={path} fill="none" stroke={up ? "var(--color-jade)" : "var(--color-coral)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function BacktestView() {
  const { s } = useSettings();
  const t = useT();
  const [tf, setTf] = useState<TF>(s.tf);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<BacktestResult>(`/api/backtest?symbol=${s.symbol}&tf=${tf}`);
      setResult(r);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const st = result?.stats;
  const digits = result?.digits ?? 2;
  const grades: Grade[] = ["A", "B", "C"];

  return (
    <div className="brief-scroll flex-1 overflow-y-auto px-4 py-6 lg:px-8">
      <div className="mx-auto max-w-[860px]">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("bt.title")}</h1>
        <p className="mt-1 max-w-[62ch] text-mute">{t("bt.lede")}</p>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <span className="font-semibold">{s.symbol}</span>
          <Segmented label={t("label.timeframe")} value={tf} onChange={(v: TF) => setTf(v)} options={TIMEFRAMES.map((x) => ({ value: x, label: x }))} />
          <button type="button" className={primaryClass} onClick={run} disabled={busy}>
            {busy ? t("bt.running") : t("bt.run")}
          </button>
        </div>
        {error && <p className="mt-4 text-coral">{error}</p>}

        {result && st && (
          <>
            <p className="mt-6 text-[13px] text-mute">
              {t("bt.period", { symbol: result.symbol, tf: result.tf, n: result.candles, from: fmtTime(result.from, s.localTime), to: fmtTime(result.to, s.localTime) })}
            </p>

            {st.trades === 0 ? (
              <p className="mt-4">{t("bt.noTrades")}</p>
            ) : (
              <>
                <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
                  <Stat label={t("bt.trades")} value={String(st.trades)} />
                  <Stat label={t("bt.winRate")} value={`${(st.winRate * 100).toFixed(0)}%`} />
                  <Stat label={t("bt.totalR")} value={fmtR(st.totalR)} tone={st.totalR >= 0 ? "good" : "bad"} />
                  <Stat label={t("bt.avgR")} value={fmtR(st.avgR)} tone={st.avgR >= 0 ? "good" : "bad"} />
                  <Stat label={t("bt.maxDd")} value={`${st.maxDrawdownR.toFixed(1)} R`} />
                  <Stat label={t("bt.pf")} value={st.profitFactor === null ? "—" : st.profitFactor.toFixed(2)} />
                  <Stat label={t("bt.wl")} value={`${st.wins} / ${st.losses}`} />
                  <Stat label={t("bt.cancelled")} value={String(st.cancelled)} />
                </dl>

                <h2 className="mb-2 mt-8 text-[13px] font-semibold text-mute">{t("bt.equity")}</h2>
                <div className="rounded-lg border border-line bg-hull p-3">
                  <EquityCurve trades={result.trades} label={t("bt.equity")} />
                </div>

                <h2 className="mb-2 mt-8 text-[13px] font-semibold text-mute">{t("bt.byGrade")}</h2>
                <table className="w-full max-w-[480px] text-left tabular-nums">
                  <thead className="text-[13px] text-mute">
                    <tr>
                      <th className="py-1 font-normal">{t("bt.grade")}</th>
                      <th className="py-1 font-normal">{t("bt.trades")}</th>
                      <th className="py-1 font-normal">{t("bt.winRate")}</th>
                      <th className="py-1 font-normal">{t("bt.totalR")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grades.map((g) => {
                      const x = result.byGrade[g];
                      return (
                        <tr key={g} className="border-t border-line">
                          <td className="py-1.5 font-semibold">{g}</td>
                          <td>{x.trades}</td>
                          <td>{x.trades ? `${(x.winRate * 100).toFixed(0)}%` : "—"}</td>
                          <td className={x.totalR >= 0 ? "text-jade" : "text-coral"}>{x.trades ? fmtR(x.totalR) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <h2 className="mb-2 mt-8 text-[13px] font-semibold text-mute">{t("bt.lastTrades")}</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-[14px] tabular-nums">
                    <thead className="text-[13px] text-mute">
                      <tr>
                        <th className="py-1 font-normal">{t("bt.entryTime")}</th>
                        <th className="py-1 font-normal">{t("bt.side")}</th>
                        <th className="py-1 font-normal">{t("bt.grade")}</th>
                        <th className="py-1 font-normal">{t("row.entry")}</th>
                        <th className="py-1 font-normal">{t("row.stop")}</th>
                        <th className="py-1 font-normal">{t("row.target")}</th>
                        <th className="py-1 text-right font-normal">{t("bt.result")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.trades
                        .slice(-25)
                        .reverse()
                        .map((tr) => (
                          <tr key={`${tr.entryTime}-${tr.entry}`} className="border-t border-line">
                            <td className="py-1.5">{fmtTime(tr.entryTime, s.localTime)}</td>
                            <td className={tr.dir === "bull" ? "text-jade" : "text-coral"}>{t(tr.dir === "bull" ? "scan.buy" : "scan.sell")}</td>
                            <td>{tr.grade}</td>
                            <td>{fmt(tr.entry, digits)}</td>
                            <td>{fmt(tr.stop, digits)}</td>
                            <td>{fmt(tr.target, digits)}</td>
                            <td className={`text-right font-semibold ${tr.resultR > 0 ? "text-jade" : "text-coral"}`}>{fmtR(tr.resultR)}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}

        <h2 className="mb-2 mt-8 text-[13px] font-semibold text-mute">{t("bt.howTitle")}</h2>
        <p className="max-w-[66ch] text-[14px] text-mute">{t("bt.how")}</p>
      </div>
    </div>
  );
}

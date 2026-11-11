"use client";

import { useState } from "react";
import { api, downloadFile, fmt, fmtR, fmtTime } from "@/lib/format";
import { useSettings, useT } from "@/lib/settings";
import {
  CHECK_KEYS,
  SESSION_KEYS,
  TIMEFRAMES,
  WEEKDAY_KEYS,
  type BacktestResult,
  type BacktestStats,
  type Grade,
  type TF,
} from "@/lib/types";
import EquityChart from "./EquityChart";
import { buttonClass, primaryClass, Segmented, Stat } from "./ui";

function defaultSpread(symbol: string): number {
  if (symbol.includes("XAU")) return 0.3;
  if (symbol.includes("XAG")) return 0.03;
  if (symbol.includes("JPY")) return 0.02;
  return 0.00015;
}

function csvCell(v: string | number): string {
  const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function exportBacktestCsv(result: BacktestResult, localTime: boolean) {
  const header = [
    "Signal Time",
    "Entry Time",
    "Exit Time",
    "Side",
    "Grade",
    "Entry",
    "Stop",
    "Target",
    "RR",
    "Exit",
    "Result (R)",
    "Checks Passed",
  ];
  const rows = result.trades.map((tr) => [
    fmtTime(tr.signalTime, localTime),
    fmtTime(tr.entryTime, localTime),
    fmtTime(tr.exitTime, localTime),
    tr.dir === "bull" ? "Buy" : "Sell",
    tr.grade,
    tr.entry.toFixed(result.digits),
    tr.stop.toFixed(result.digits),
    tr.target.toFixed(result.digits),
    tr.rr.toFixed(2),
    (tr.exitReason ?? "").toUpperCase(),
    tr.resultR.toFixed(4),
    (tr.checks ?? []).filter((c) => c.ok).map((c) => c.key).join(";"),
  ]);
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
  downloadFile(`backtest-${result.symbol}-${result.tf}.csv`, csv, "text/csv;charset=utf-8");
}

function BreakdownTable({
  title,
  colLabel,
  rows,
}: {
  title: string;
  colLabel: string;
  rows: { key: string; label: string; stats: BacktestStats }[];
}) {
  const t = useT();
  return (
    <div className="min-w-0">
      <h2 className="mb-2 text-[13px] font-semibold text-mute">{title}</h2>
      <table className="w-full text-left text-[14px] tabular-nums">
        <thead className="text-[13px] text-mute">
          <tr>
            <th className="py-1 font-normal">{colLabel}</th>
            <th className="py-1 font-normal">{t("bt.trades")}</th>
            <th className="py-1 font-normal">{t("bt.winRate")}</th>
            <th className="py-1 font-normal">{t("bt.avgR")}</th>
            <th className="py-1 text-right font-normal">{t("bt.totalR")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, label, stats: x }) => (
            <tr key={key} className="border-t border-line">
              <td className="py-1.5 font-semibold">{label}</td>
              <td>{x.trades}</td>
              <td>{x.trades ? `${(x.winRate * 100).toFixed(0)}%` : "—"}</td>
              <td className={x.trades ? (x.avgR >= 0 ? "text-jade" : "text-coral") : "text-mute"}>
                {x.trades ? fmtR(x.avgR) : "—"}
              </td>
              <td className={`text-right ${x.trades ? (x.totalR >= 0 ? "text-jade" : "text-coral") : "text-mute"}`}>
                {x.trades ? fmtR(x.totalR) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BacktestPanel({ symbol, initialTf, localTime }: { symbol: string; initialTf: TF; localTime: boolean }) {
  const t = useT();
  const [tf, setTf] = useState<TF>(initialTf);
  const [spread, setSpread] = useState<string>(() => String(defaultSpread(symbol)));
  const [commissionR, setCommissionR] = useState<string>("0.05");
  const [partialTp, setPartialTp] = useState<boolean>(true);
  const [breakEven, setBreakEven] = useState<boolean>(true);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const sp = Math.max(0, Number(spread) || 0);
      const cm = Math.max(0, Number(commissionR) || 0);
      const params = new URLSearchParams({
        symbol,
        tf,
        spread: String(sp),
        commissionR: String(cm),
        partialTp: String(partialTp),
        breakEven: String(breakEven),
      });
      const r = await api<BacktestResult>(`/api/backtest?${params.toString()}`);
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
  const activeWeekdays = result
    ? WEEKDAY_KEYS.filter((d) => result.byWeekday[d].trades > 0 || (d !== "sat" && d !== "sun"))
    : [];

  return (
    <div className="mx-auto max-w-[960px]">
      <h1 className="text-[28px] font-semibold tracking-tight">{t("bt.title")}</h1>
      <p className="mt-1 max-w-[62ch] text-mute">{t("bt.lede")}</p>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <span className="font-semibold">{symbol}</span>
        <Segmented label={t("label.timeframe")} value={tf} onChange={(v: TF) => setTf(v)} options={TIMEFRAMES.map((x) => ({ value: x, label: x }))} />
        <button type="button" className={primaryClass} onClick={run} disabled={busy}>
          {busy ? t("bt.running") : t("bt.run")}
        </button>
        {result && result.trades.length > 0 && (
          <button type="button" className={buttonClass} onClick={() => exportBacktestCsv(result, localTime)}>
            {t("bt.exportCsv")}
          </button>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 rounded-lg border border-line bg-hull px-3 py-2.5 text-[13px]">
        <label className="flex items-center gap-2 text-mute">
          <span>{t("bt.spread")}</span>
          <input
            type="number"
            min="0"
            step="any"
            value={spread}
            onChange={(e) => setSpread(e.target.value)}
            className="w-20 rounded border border-line bg-water px-2 py-1 text-ink tabular-nums"
          />
        </label>
        <label className="flex items-center gap-2 text-mute">
          <span>{t("bt.commission")}</span>
          <input
            type="number"
            min="0"
            max="2"
            step="0.01"
            value={commissionR}
            onChange={(e) => setCommissionR(e.target.value)}
            className="w-20 rounded border border-line bg-water px-2 py-1 text-ink tabular-nums"
          />
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-ink">
          <input type="checkbox" checked={partialTp} onChange={(e) => setPartialTp(e.target.checked)} className="accent-gold" />
          <span>{t("bt.partialTp")}</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-ink">
          <input type="checkbox" checked={breakEven} onChange={(e) => setBreakEven(e.target.checked)} className="accent-gold" />
          <span>{t("bt.breakEven")}</span>
        </label>
      </div>

      {error && <p className="mt-4 text-coral">{error}</p>}

      {result && st && (
        <>
          <p className="mt-6 text-[13px] text-mute">
            {t("bt.period", { symbol: result.symbol, tf: result.tf, n: result.candles, from: fmtTime(result.from, localTime), to: fmtTime(result.to, localTime) })}
          </p>

          {st.trades === 0 ? (
            <p className="mt-4">{t("bt.noTrades")}</p>
          ) : (
            <>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-5">
                <Stat label={t("bt.trades")} value={String(st.trades)} />
                <Stat label={t("bt.winRate")} value={`${(st.winRate * 100).toFixed(0)}%`} />
                <Stat label={t("bt.totalR")} value={fmtR(st.totalR)} tone={st.totalR >= 0 ? "good" : "bad"} />
                <Stat label={t("bt.expectancy")} value={fmtR(st.expectancy)} tone={st.expectancy >= 0 ? "good" : "bad"} />
                <Stat label={t("bt.pf")} value={st.profitFactor === null ? "—" : st.profitFactor.toFixed(2)} />
                <Stat label={t("bt.maxDd")} value={`${st.maxDrawdownR.toFixed(1)} R`} />
                <Stat label={t("bt.wl")} value={`${st.wins} / ${st.losses}`} />
                <Stat label={t("bt.avgWinLoss")} value={`+${st.avgWinR.toFixed(2)} / -${st.avgLossR.toFixed(2)} R`} />
                <Stat label={t("bt.cancelled")} value={String(st.cancelled)} />
              </dl>

              <h2 className="mb-2 mt-8 text-[13px] font-semibold text-mute">{t("bt.equity")}</h2>
              <div className="rounded-lg border border-line bg-hull p-3">
                <EquityChart trades={result.trades} from={result.from} localTime={localTime} label={t("bt.equity")} />
              </div>

              <div className="mt-8 grid gap-8 md:grid-cols-2">
                <BreakdownTable
                  title={t("bt.byGrade")}
                  colLabel={t("bt.grade")}
                  rows={grades.map((g) => ({ key: g, label: g, stats: result.byGrade[g] }))}
                />
                <BreakdownTable
                  title={t("bt.bySession")}
                  colLabel={t("bt.session")}
                  rows={SESSION_KEYS.map((k) => ({ key: k, label: t(`bt.session.${k}`), stats: result.bySession[k] }))}
                />
              </div>

              <div className="mt-8 grid gap-8 md:grid-cols-2">
                <BreakdownTable
                  title={t("bt.byWeekday")}
                  colLabel={t("bt.weekday")}
                  rows={activeWeekdays.map((d) => ({ key: d, label: t(`bt.day.${d}`), stats: result.byWeekday[d] }))}
                />
                <div className="min-w-0">
                  <h2 className="mb-2 text-[13px] font-semibold text-mute">{t("bt.byCheck")}</h2>
                  <table className="w-full text-left text-[13px] tabular-nums">
                    <thead className="text-mute">
                      <tr>
                        <th className="py-1 font-normal">{t("bt.rule")}</th>
                        <th className="py-1 font-normal">{t("bt.passed")}</th>
                        <th className="py-1 text-right font-normal">{t("bt.failed")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {CHECK_KEYS.map((k) => {
                        const row = result.byCheck[k];
                        const p = row.passed;
                        const f = row.failed;
                        return (
                          <tr key={k} className="border-t border-line">
                            <td className="py-1.5 font-medium">{t(`bt.rule.${k}`)}</td>
                            <td className={p.trades ? (p.avgR >= 0 ? "text-jade" : "text-coral") : "text-mute"}>
                              {p.trades ? `${p.trades} (${(p.winRate * 100).toFixed(0)}%, ${fmtR(p.avgR)})` : "—"}
                            </td>
                            <td className={`text-right ${f.trades ? (f.avgR >= 0 ? "text-jade" : "text-coral") : "text-mute"}`}>
                              {f.trades ? `${f.trades} (${(f.winRate * 100).toFixed(0)}%, ${fmtR(f.avgR)})` : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <h2 className="mb-2 mt-8 text-[13px] font-semibold text-mute">{t("bt.lastTrades")}</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-[14px] tabular-nums">
                  <thead className="text-[13px] text-mute">
                    <tr>
                      <th className="py-1 font-normal">{t("bt.entryTime")}</th>
                      <th className="py-1 font-normal">{t("bt.side")}</th>
                      <th className="py-1 font-normal">{t("bt.grade")}</th>
                      <th className="py-1 font-normal">{t("row.entry")}</th>
                      <th className="py-1 font-normal">{t("row.stop")}</th>
                      <th className="py-1 font-normal">{t("row.target")}</th>
                      <th className="py-1 font-normal">{t("bt.exit")}</th>
                      <th className="py-1 text-right font-normal">{t("bt.result")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.trades
                      .slice(-25)
                      .reverse()
                      .map((tr) => (
                        <tr key={`${tr.entryTime}-${tr.entry}`} className="border-t border-line">
                          <td className="py-1.5">{fmtTime(tr.entryTime, localTime)}</td>
                          <td className={tr.dir === "bull" ? "text-jade" : "text-coral"}>{t(tr.dir === "bull" ? "scan.buy" : "scan.sell")}</td>
                          <td>{tr.grade}</td>
                          <td>{fmt(tr.entry, digits)}</td>
                          <td>{fmt(tr.stop, digits)}</td>
                          <td>{fmt(tr.target, digits)}</td>
                          <td className="text-mute">{tr.exitReason ? t(`bt.exit.${tr.exitReason}`) : "—"}</td>
                          <td className={`text-right font-semibold ${tr.resultR > 0 ? "text-jade" : tr.resultR < 0 ? "text-coral" : "text-mute"}`}>
                            {fmtR(tr.resultR)}
                          </td>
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
  );
}

export default function BacktestView() {
  const { s } = useSettings();
  return (
    <div className="brief-scroll flex-1 overflow-y-auto px-4 py-6 lg:px-8">
      <BacktestPanel key={s.symbol} symbol={s.symbol} initialTf={s.tf} localTime={s.localTime} />
    </div>
  );
}

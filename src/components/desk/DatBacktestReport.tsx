"use client";

import { fmtR } from "@/lib/desk/format";
import { useT } from "@/lib/desk/settings";
import type { BacktestStats, DatBacktestResult, DatVariantKey } from "@/lib/desk/types";
import { Stat } from "./ui";

/** Under this many trades a win rate is mostly noise. */
const MIN_RELIABLE_TRADES = 30;
const VARIANTS: DatVariantKey[] = ["smcLimit", "smcAligned", "fvgLevel", "smcZone", "smcCandle", "dat", "trigger", "breakout", "nyBreakout", "silverBullet"];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const pf = (s: BacktestStats) => (s.profitFactor === null ? "–" : s.profitFactor.toFixed(2));
const tone = (r: number) => (r > 0 ? "text-jade" : r < 0 ? "text-coral" : "");

function StatsRow({ label, s, recent }: { label: string; s: BacktestStats; recent?: BacktestStats }) {
  const t = useT();
  return (
    <tr className="border-t border-line">
      <th scope="row" className="py-2 pr-3 text-left font-medium">
        {label}
      </th>
      <td data-label={t("bt.dat.col.trades")} className="px-2 text-right">{s.trades}</td>
      <td data-label={t("bt.dat.col.win")} className="px-2 text-right">{pct(s.winRate)}</td>
      <td data-label={t("bt.dat.col.total")} className={`px-2 text-right ${tone(s.totalR)}`}>{fmtR(s.totalR)}</td>
      <td data-label={t("bt.dat.col.exp")} className={`px-2 text-right ${tone(s.expectancy)}`}>{fmtR(s.expectancy)}</td>
      <td data-label={t("bt.dat.col.pf")} className="px-2 text-right">{pf(s)}</td>
      <td data-label={t("bt.dat.col.dd")} className="px-2 text-right text-coral">{s.maxDrawdownR.toFixed(1)} R</td>
      {recent && <td data-label={t("bt.dat.col.recent")} className={`pl-2 text-right ${tone(recent.totalR)}`}>{fmtR(recent.totalR)}</td>}
    </tr>
  );
}

export default function DatBacktestReport({ result }: { result: DatBacktestResult }) {
  const t = useT();
  const s = result.dat.stats;
  const trades = result.dat.trades;
  const avgRr = trades.length ? trades.reduce((sum, x) => sum + x.rr, 0) / trades.length : 0;
  const breakEven = avgRr > 0 ? 1 / (1 + avgRr) : 0;
  const patterns = Object.entries(result.dat.byPattern).sort((a, b) => b[1].trades - a[1].trades);
  const head = ["bt.dat.col.trades", "bt.dat.col.win", "bt.dat.col.total", "bt.dat.col.exp", "bt.dat.col.pf", "bt.dat.col.dd"];

  return (
    <div className="mt-4 space-y-6">
      <dl className="grid grid-cols-2 gap-4 rounded-lg border border-line bg-hull p-4 sm:grid-cols-4">
        <Stat label={t("bt.dat.col.trades")} value={String(s.trades)} />
        <Stat label={t("bt.dat.col.win")} value={pct(s.winRate)} tone={s.winRate >= breakEven ? "good" : "bad"} />
        <Stat label={t("bt.dat.col.total")} value={fmtR(s.totalR)} tone={s.totalR > 0 ? "good" : s.totalR < 0 ? "bad" : undefined} />
        <Stat label={t("bt.dat.col.pf")} value={pf(s)} />
      </dl>

      <p className="max-w-[66ch] text-[14px] text-mute">
        {t("bt.dat.breakEven", { rr: avgRr.toFixed(1), pct: pct(breakEven) })}
        {s.trades < MIN_RELIABLE_TRADES && <span className="text-gold"> {t("bt.dat.small", { n: s.trades })}</span>}
      </p>

      <section>
        <h2 className="mb-2 text-[13px] font-semibold text-mute">{t("bt.dat.compare")}</h2>
        <div className="overflow-x-auto">
          <table className="table-cards w-full text-[13px] tabular-nums [--cards-cols:3] sm:min-w-[560px]">
            <thead className="text-mute">
              <tr>
                <th className="py-1.5 text-left font-medium">{t("bt.dat.col.rule")}</th>
                {head.map((k) => (
                  <th key={k} className="px-2 text-right font-medium">
                    {t(k)}
                  </th>
                ))}
                <th className="pl-2 text-right font-medium">{t("bt.dat.col.recent")}</th>
              </tr>
            </thead>
            <tbody>
              {VARIANTS.map((v) => {
                const row = result[v];
                return row ? <StatsRow key={v} label={t(`bt.dat.variant.${v}`)} s={row.stats} recent={row.recent.stats} /> : null;
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[13px] text-mute">{t("bt.dat.compareHint")}</p>
      </section>

      <section>
        <h2 className="mb-2 text-[13px] font-semibold text-mute">{t("bt.dat.byPattern")}</h2>
        <div className="overflow-x-auto">
          <table className="table-cards w-full text-[13px] tabular-nums [--cards-cols:3] sm:min-w-[520px]">
            <thead className="text-mute">
              <tr>
                <th className="py-1.5 text-left font-medium">{t("bt.dat.col.pattern")}</th>
                {head.map((k) => (
                  <th key={k} className="px-2 text-right font-medium">
                    {t(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(["bull", "bear"] as const).map((d) => (
                <StatsRow key={d} label={t(d === "bull" ? "bt.dat.buys" : "bt.dat.sells")} s={result.dat.byDir[d]} />
              ))}
              {patterns.map(([kind, ps]) => (
                <StatsRow key={kind} label={t(`pat.${kind}`)} s={ps} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="max-w-[66ch] text-[13px] text-mute">{t("bt.dat.how")}</p>
    </div>
  );
}

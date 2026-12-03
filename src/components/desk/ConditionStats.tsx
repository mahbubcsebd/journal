"use client";

import { fmtR } from "@/lib/desk/format";
import { useT } from "@/lib/desk/settings";
import { conditionStats, MIN_SAMPLE, type SideStats } from "@/lib/desk/snapshotStats";
import type { JournalTrade } from "@/lib/desk/types";

function Cell({ stats }: { stats: SideStats }) {
  const t = useT();
  if (!stats.trades) return <td className="py-1.5 text-right text-mute">—</td>;
  const thin = stats.trades < MIN_SAMPLE;
  return (
    <td className="py-1.5 pl-3 text-right">
      <span className={thin ? "text-gold" : "text-mute"} title={thin ? t("cond.thin", { n: MIN_SAMPLE }) : undefined}>
        {stats.trades} · {(stats.winRate * 100).toFixed(0)}%
      </span>{" "}
      <span className={`font-semibold ${stats.avgR > 0 ? "text-jade" : stats.avgR < 0 ? "text-coral" : "text-mute"}`}>{fmtR(stats.avgR)}</span>
    </td>
  );
}

/** Which saved conditions go with winning trades. */
export default function ConditionStats({ trades }: { trades: readonly JournalTrade[] }) {
  const t = useT();
  const { total, rows } = conditionStats(trades);
  if (!total) return null;
  return (
    <section className="mt-6 rounded-lg border border-line bg-hull p-4">
      <h2 className="text-[13px] font-semibold text-mute">{t("cond.title", { n: total })}</h2>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-[13px] tabular-nums">
          <thead className="text-mute">
            <tr>
              <th scope="col" className="py-1 text-left font-medium">{t("cond.condition")}</th>
              <th scope="col" className="py-1 pl-3 text-right font-medium">{t("cond.met")}</th>
              <th scope="col" className="py-1 pl-3 text-right font-medium">{t("cond.notMet")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" className="py-1.5 text-left font-normal">{t(`cond.${r.key}`)}</th>
                <Cell stats={r.met} />
                <Cell stats={r.notMet} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12px] text-mute">{t("cond.hint", { n: MIN_SAMPLE })}</p>
    </section>
  );
}

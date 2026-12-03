"use client";

import { fmt } from "@/lib/desk/format";
import { useSettings, useT } from "@/lib/desk/settings";
import type { OpenPosition } from "@/lib/desk/types";
import { usePositionRisks } from "@/lib/desk/usePositionRisks";

/** Red warning for open trades on this market that risk more than the limit or have no stop. */
export default function PositionRiskBanner({ positions, symbol }: { positions: readonly OpenPosition[]; symbol: string }) {
  const t = useT();
  const { s } = useSettings();
  const { rows, limit } = usePositionRisks(positions, symbol);
  const risky = rows.filter((r) => r.risk.over);
  if (!risky.length) return null;

  return (
    <div role="alert" className="mx-5 mt-4 rounded-md border border-coral/60 bg-coral/15 px-3 py-3 text-[13px]">
      <p className="font-semibold text-coral">{t("prisk.title")}</p>
      <ul className="mt-1.5 space-y-1.5 text-ink">
        {risky.map(({ position: p, risk: r }) => (
          <li key={p.ticket} className="tabular-nums">
            {r.risk === null
              ? t("prisk.noStop", { side: p.dir === "bull" ? "BUY" : "SELL", lots: p.volume.toFixed(2), ticket: p.ticket })
              : t("prisk.over", {
                  side: p.dir === "bull" ? "BUY" : "SELL",
                  lots: p.volume.toFixed(2),
                  money: fmt(r.risk, 2),
                  pct: ((r.pct ?? 0) * 100).toFixed(1),
                  limit: fmt(limit, 2),
                  limitPct: s.riskPct,
                })}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-mute">{t("prisk.fix")}</p>
    </div>
  );
}

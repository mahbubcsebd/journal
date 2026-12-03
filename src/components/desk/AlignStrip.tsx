"use client";

import { tfLabel } from "@/lib/desk/format";
import type { AlignState, MtfAlign } from "@/lib/desk/mtfAlign";
import { useT } from "@/lib/desk/settings";
import type { TF } from "@/lib/desk/types";
import { TREND_COLOR } from "./Brief";

const PILL: Record<AlignState, string> = {
  aligned: "border-jade/50 bg-jade/15 text-jade",
  mixed: "border-gold/50 bg-gold/15 text-gold",
  against: "border-coral/50 bg-coral/15 text-coral",
};
const EDGE: Record<AlignState, string> = { aligned: "border-jade", mixed: "border-gold", against: "border-coral" };

interface Props {
  align: MtfAlign;
  /** set when the plan comes from another timeframe than the chart */
  planTf: TF | null;
  onTimeframe(tf: TF): void;
}

/** D.A.T stack: H4 direction, H1 area, M15 trigger; trade only when all three agree. */
export default function AlignStrip({ align, planTf, onTimeframe }: Props) {
  const t = useT();
  return (
    <section aria-label={t("align.title")} className={`border-b border-l-2 border-b-line px-5 py-3 ${EDGE[align.state]}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold uppercase tracking-wider text-mute">{t("align.title")}</span>
        <span className={`rounded-full border px-2.5 py-0.5 text-[12px] font-bold ${PILL[align.state]}`}>{t(`align.${align.state}`)}</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {align.rows.map((r) => (
          <button
            key={r.tf}
            type="button"
            onClick={() => onTimeframe(r.tf)}
            className="rounded-md bg-deck/60 px-2 py-1.5 text-left transition-colors hover:bg-deck"
          >
            <span className="block text-[11px] text-mute">
              <b className="text-ink">{r.role}</b> · {tfLabel(r.tf)}
            </span>
            <span className={`block text-[13px] font-semibold ${TREND_COLOR[r.trend]}`}>{t(`trend.${r.trend}`)}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-mute">
        {t(`align.${align.state}.hint`)}
        {planTf && <> · {t("align.planFrom", { tf: tfLabel(planTf) })}</>}
      </p>
    </section>
  );
}

"use client";

import { fmt, lotSize } from "@/lib/desk/format";
import { preTradeChecks, type PreTradeItem } from "@/lib/desk/positionRisk";
import { useSettings, useT, type T } from "@/lib/desk/settings";
import type { Analysis, OpenPosition, Setup } from "@/lib/desk/types";
import { usePositionRisks } from "@/lib/desk/usePositionRisks";
import { useSymbolInfo } from "@/lib/desk/useSymbolInfo";
import { CheckRow } from "./BriefSections";

interface Props {
  analysis: Analysis;
  setup: Setup;
  /** entry and stop of the trade the user would take now */
  entry: number;
  stop: number;
  confirmed: boolean;
  newsTitle: string | null;
  positions: readonly OpenPosition[];
  digits: number;
}

function itemText(item: PreTradeItem, p: Props, t: T, lots: string, money: string, pct: number) {
  const dir = t(p.setup.dir === "bull" ? "word.bullish" : "word.bearish");
  switch (item.key) {
    case "trend":
      return t("pre.trend", { tf: p.analysis.tf, htf: p.analysis.htf ?? t("dat.htf"), dir });
    case "confirm":
      return t(item.ok ? "pre.confirm.ok" : "pre.confirm");
    case "lot":
      return item.ok ? t("pre.lot", { lots, money, pct }) : t("pre.lot.over");
    case "news":
      return p.newsTitle ? t("pre.news.hit", { title: p.newsTitle }) : t("pre.news");
  }
}

/** The four checks to pass before every trade, under the setup. */
export default function PreTradeChecklist(props: Props) {
  const t = useT();
  const { s } = useSettings();
  const info = useSymbolInfo(props.analysis.symbol);
  const { overRisk } = usePositionRisks(props.positions, props.analysis.symbol);
  const riskMoney = (s.balance * s.riskPct) / 100;
  const lot = lotSize(props.analysis.symbol, props.entry, props.stop, riskMoney, info);
  const items = preTradeChecks({
    trend: props.analysis.trend,
    htfTrend: props.analysis.htfTrend,
    setupDir: props.setup.dir,
    confirmed: props.confirmed,
    overRisk,
    newsNear: props.newsTitle !== null,
  });
  const ready = items.every((x) => x.ok);
  const lots = lot.lots >= 0.01 ? lot.lots.toFixed(2) : "0.00";

  return (
    <section className="border-t border-line px-5 py-5" aria-labelledby="pre-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="pre-title" className="text-[13px] font-semibold text-mute">
          {t("pre.title")}
        </h2>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${
            ready ? "border-jade/60 bg-jade/15 text-jade" : "border-coral/60 bg-coral/15 text-coral"
          }`}
        >
          {t(ready ? "pre.ready" : "pre.notReady")}
        </span>
      </div>
      <ol className="mt-3 space-y-1.5 text-[14px]">
        {items.map((item) => (
          <CheckRow key={item.key} ok={item.ok}>
            {itemText(item, props, t, lots, fmt(lot.loss, 2), s.riskPct)}
            {!item.ok && <span className="sr-only"> ({t("check.notMet")})</span>}
          </CheckRow>
        ))}
      </ol>
      {lot.lots < 0.01 && <p className="mt-2 text-[13px] text-coral">{t("lot.tooSmall", { money: fmt(riskMoney, 2) })}</p>}
    </section>
  );
}

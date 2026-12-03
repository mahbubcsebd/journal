"use client";

import { CONFIRM_BARS, type ConfirmEntry, type ConfirmStatus } from "@/lib/desk/confirmEntry";
import { fmt, lotSize } from "@/lib/desk/format";
import { useSettings, useT } from "@/lib/desk/settings";
import type { Setup } from "@/lib/desk/types";
import { useSymbolInfo } from "@/lib/desk/useSymbolInfo";
import { BOX, BOX_TONE, type Tone } from "./Chips";
import PriceTiles from "./PriceTiles";
import { Segmented } from "./ui";

interface Props {
  symbol: string;
  setup: Setup;
  /** null in limit mode */
  confirm: ConfirmEntry | null;
  digits: number;
  /** high-impact news is close: do not act on a confirmation */
  blocked?: boolean;
}

const STATUS_TONE: Record<ConfirmStatus, Tone> = {
  touch: "gold",
  waiting: "gold",
  confirmed: "jade",
  missed: "coral",
  stopped: "coral",
  expired: "coral",
};

export interface PlanPrices {
  entry: number;
  stop: number;
  target: number;
  rr: number;
}

/** Entry / stop / target (click to copy for MT5) and the lot size for the risk setting. */
export function TradePlan({ symbol, plan, digits }: { symbol: string; plan: PlanPrices; digits: number }) {
  const t = useT();
  const { s: settings } = useSettings();
  const info = useSymbolInfo(symbol);
  const riskMoney = (settings.balance * settings.riskPct) / 100;
  const lot = lotSize(symbol, plan.entry, plan.stop, riskMoney, info);
  return (
    <>
      <div className="mt-3">
        <PriceTiles
          entry={plan.entry}
          stop={plan.stop}
          target={plan.target}
          rr={plan.rr}
          digits={digits}
          captions={{ stop: t("row.risk", { x: fmt(Math.abs(plan.entry - plan.stop), digits) }), reward: t("row.perR") }}
        />
      </div>
      <p className="mt-2 text-[13px] tabular-nums">
        {lot.lots >= 0.01
          ? t("lot.line", { lots: lot.lots.toFixed(2), money: fmt(lot.loss, 2), limit: fmt(riskMoney, 2), pct: settings.riskPct })
          : t("lot.tooSmall", { money: fmt(riskMoney, 2) })}
        {!lot.exact && <span className="text-mute"> {t("lot.approx")}</span>}
      </p>
    </>
  );
}

export default function ConfirmEntryPanel({ symbol, setup, confirm, digits, blocked = false }: Props) {
  const t = useT();
  const { s, set } = useSettings();

  return (
    <section className="border-t border-line px-4 sm:px-5 py-5" aria-labelledby="entry-mode-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="entry-mode-title" className="text-[13px] font-semibold text-mute">
          {t("entry.title")}
        </h2>
        <Segmented
          label={t("entry.title")}
          value={s.entryMode}
          onChange={(entryMode) => set({ entryMode })}
          options={[
            { value: "limit", label: t("entry.limit") },
            { value: "confirm", label: t("entry.confirm") },
          ]}
        />
      </div>

      {!confirm ? (
        <p className="mt-3 text-[13px] text-mute">{t("entry.limit.hint", { price: fmt(setup.entry, digits) })}</p>
      ) : (
        <>
          <p className={`mt-3 text-[14px] ${BOX} ${BOX_TONE[STATUS_TONE[confirm.status]]}`}>
            <span className="font-semibold">{t(`entry.status.${confirm.status}`)}</span>
            <span className="block text-ink">
              {t(`entry.body.${confirm.status}`, {
                bottom: fmt(setup.zoneBottom, digits),
                top: fmt(setup.zoneTop, digits),
                n: confirm.barsLeft,
                m: CONFIRM_BARS,
                dir: t(setup.dir === "bull" ? "word.bullish" : "word.bearish"),
                name: confirm.trigger ? t(`pat.${confirm.trigger.kind}`) : "",
              })}
            </span>
          </p>
          {blocked && confirm.status === "confirmed" ? (
            <p className="mt-3 rounded-md border border-coral/50 bg-coral/15 px-3 py-2 text-[13px] font-medium">{t("entry.newsBlocked")}</p>
          ) : (
            confirm.plan && <TradePlan symbol={symbol} plan={confirm.plan} digits={digits} />
          )}
          <p className="mt-3 text-[12px] text-mute">{t("entry.confirm.hint")}</p>
        </>
      )}
    </section>
  );
}

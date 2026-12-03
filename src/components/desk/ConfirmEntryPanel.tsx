"use client";

import { CONFIRM_BARS, type ConfirmEntry, type ConfirmStatus } from "@/lib/desk/confirmEntry";
import { fmt, lotSize } from "@/lib/desk/format";
import { useSettings, useT } from "@/lib/desk/settings";
import type { Setup } from "@/lib/desk/types";
import { useSymbolInfo } from "@/lib/desk/useSymbolInfo";
import CopyPrice from "./CopyPrice";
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

const STATUS_CLASS: Record<ConfirmStatus, string> = {
  touch: "border-gold text-gold",
  waiting: "border-gold text-gold",
  confirmed: "border-jade text-jade",
  missed: "border-coral text-coral",
  stopped: "border-coral text-coral",
  expired: "border-coral text-coral",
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
      <dl className="mt-3 grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1.5 rounded-md bg-deck px-3 py-3 tabular-nums">
        <dt className="text-[13px] text-mute">{t("dat.plan.entry")}</dt>
        <dd className="font-medium">
          <CopyPrice value={plan.entry} digits={digits} />
        </dd>
        <dt className="text-[13px] text-mute">{t("dat.plan.stop")}</dt>
        <dd className="font-medium text-coral">
          <CopyPrice value={plan.stop} digits={digits} />
        </dd>
        <dt className="text-[13px] text-mute">{t("dat.plan.target")}</dt>
        <dd className="font-medium text-jade">
          <CopyPrice value={plan.target} digits={digits} />
        </dd>
        <dt className="text-[13px] text-mute">{t("row.reward")}</dt>
        <dd className="font-medium">{plan.rr.toFixed(1)} R</dd>
      </dl>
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
    <section className="border-t border-line px-5 py-5" aria-labelledby="entry-mode-title">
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
          <p className={`mt-3 border-l-2 pl-3 text-[14px] ${STATUS_CLASS[confirm.status]}`}>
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

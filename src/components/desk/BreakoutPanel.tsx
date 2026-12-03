"use client";

import { fmt, fmtClock } from "@/lib/desk/format";
import type { LondonBreakout } from "@/lib/desk/londonBreakout";
import { useT } from "@/lib/desk/settings";
import { TradePlan } from "./ConfirmEntryPanel";
import { buttonClass } from "./ui";

interface Props {
  symbol: string;
  read: LondonBreakout;
  digits: number;
  localTime: boolean;
  /** high-impact news is close: do not act on the signal */
  blocked?: boolean;
  /** opens the save dialog (paper trade in the journal); absent in replay */
  onSave?: () => void;
}

type Shown = LondonBreakout["status"] | "enter";

const STATUS_CLASS: Record<Shown, string> = {
  forming: "border-gold text-gold",
  waiting: "border-gold text-gold",
  enter: "border-jade text-jade",
  open: "border-gold text-gold",
  target: "border-jade text-jade",
  stop: "border-coral text-coral",
  closed: "border-line text-mute",
  noBreak: "border-line text-mute",
};

/** London breakout of the Asian range: a simple non-SMC plan, one trade a day. */
export default function BreakoutPanel({ symbol, read, digits, localTime, blocked = false, onSave }: Props) {
  const t = useT();
  const shown: Shown = read.fresh ? "enter" : read.status;
  const clock = (x: number) => fmtClock(x, localTime, { hour: "numeric", minute: "2-digit" });
  const trade = read.trade;

  return (
    <section className="border-t border-line px-5 py-5" aria-labelledby="breakout-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="breakout-title" className="text-[13px] font-semibold text-mute">
          {t("lb.title")}
        </h2>
        <span className="text-[12px] tabular-nums text-mute">
          {t("lb.window", { from: clock(read.londonFrom), to: clock(read.londonTo) })}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-center tabular-nums">
        {(
          [
            ["lb.high", read.high],
            ["lb.mid", read.mid],
            ["lb.low", read.low],
          ] as const
        ).map(([key, value]) => (
          <div key={key} className="rounded-md bg-deck px-2 py-2">
            <dt className="text-[12px] text-mute">{t(key)}</dt>
            <dd className="font-medium">{fmt(value, digits)}</dd>
          </div>
        ))}
      </dl>

      <p className={`mt-3 border-l-2 pl-3 text-[14px] ${STATUS_CLASS[shown]}`}>
        <span className="font-semibold">
          {t(`lb.status.${shown}`, { dir: trade ? t(trade.dir === "bull" ? "lb.buy" : "lb.sell") : "" })}
        </span>
        <span className="block text-ink">
          {t(`lb.body.${shown}`, { high: fmt(read.high, digits), low: fmt(read.low, digits), from: clock(read.londonFrom), to: clock(read.londonTo) })}
        </span>
      </p>

      {trade && read.status === "open" &&
        (blocked ? (
          <p className="mt-3 rounded-md border border-coral/50 bg-coral/15 px-3 py-2 text-[13px] font-medium">{t("entry.newsBlocked")}</p>
        ) : (
          <>
            <TradePlan symbol={symbol} plan={trade} digits={digits} />
            {onSave && (
              <button type="button" onClick={onSave} className={`${buttonClass} mt-3`}>
                {t("lb.save")}
              </button>
            )}
          </>
        ))}
      <p className="mt-3 text-[12px] text-mute">{t("lb.hint")}</p>
    </section>
  );
}

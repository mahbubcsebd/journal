"use client";

import { fmt, fmtClock } from "@/lib/desk/format";
import { isBreakoutLive, type SessionBreakout } from "@/lib/desk/londonBreakout";
import { useT } from "@/lib/desk/settings";
import { BOX, BOX_TONE, DIR_SECTION, DirBadge, Tag, type Tone } from "./Chips";
import { TradePlan } from "./ConfirmEntryPanel";
import LondonForwardLine from "./LondonForwardLine";
import { CopyTile } from "./PriceTiles";
import { buttonClass } from "./ui";

interface Props {
  symbol: string;
  read: SessionBreakout;
  digits: number;
  localTime: boolean;
  /** high-impact news is close: do not act on the signal */
  blocked?: boolean;
  /** opens the save dialog (paper trade in the journal); absent in replay */
  onSave?: () => void;
}

type Shown = SessionBreakout["status"] | "enter";

const STATUS_TONE: Record<Shown, Tone> = {
  forming: "gold",
  waiting: "gold",
  enter: "jade",
  open: "gold",
  target: "jade",
  stop: "coral",
  closed: "mute",
  noBreak: "mute",
};

/** Section id per breakout, for links from the entry list. */
export const breakoutSectionId = (kind: SessionBreakout["kind"]) => `breakout-${kind}`;

/** A session breakout (London of the Asian range, New York of the London range): a simple non-SMC plan, one trade a day. */
export default function BreakoutPanel({ symbol, read, digits, localTime, blocked = false, onSave }: Props) {
  const t = useT();
  const shown: Shown = read.fresh ? "enter" : read.status;
  const clock = (x: number) => fmtClock(x, localTime, { hour: "numeric", minute: "2-digit" });
  const trade = read.trade;
  const k = read.kind;
  const id = breakoutSectionId(k);
  const live = isBreakoutLive(read);

  return (
    <section id={id} className={`scroll-mt-4 border-t border-line px-4 sm:px-5 py-5 ${trade ? DIR_SECTION[trade.dir] : ""}`} aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={`${id}-title`} className="flex items-center gap-2 whitespace-nowrap text-[13px] font-semibold text-ink">
          {live && <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-jade" />}
          {t(`lb.title.${k}`)}
          {k === "ny" && <Tag tone="coral">{t("lb.loss")}</Tag>}
        </h2>
        <span className="text-[12px] tabular-nums text-mute">
          {t(`lb.window.${k}`, { from: clock(read.tradeFrom), to: clock(read.tradeTo) })}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <CopyTile tone="jade" label={t(`lb.high.${k}`)} text={fmt(read.high, digits)} plain={read.high.toFixed(digits)} caption={t("lb.high.hint")} />
        <CopyTile tone="coral" label={t(`lb.low.${k}`)} text={fmt(read.low, digits)} plain={read.low.toFixed(digits)} caption={t("lb.low.hint")} />
        <CopyTile
          tone="gold"
          label={t("lb.mid")}
          text={fmt(read.mid, digits)}
          plain={read.mid.toFixed(digits)}
          caption={t("lb.mid.hint", { x: fmt(read.high - read.low, digits) })}
          className="col-span-2"
        />
      </div>

      <p className={`mt-3 text-[14px] ${BOX} ${BOX_TONE[STATUS_TONE[shown]]}`}>
        <span className="flex flex-wrap items-center gap-2 font-semibold">
          {trade && <DirBadge dir={trade.dir} />}
          {t(`lb.status.${shown}`, { dir: trade ? t(trade.dir === "bull" ? "lb.buy" : "lb.sell") : "" })}
        </span>
        <span className="block text-ink">
          {t(`lb.body.${shown}`, {
            high: fmt(read.high, digits),
            low: fmt(read.low, digits),
            from: clock(read.tradeFrom),
            to: clock(read.tradeTo),
            until: clock(read.rangeTo),
          })}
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
      <p className="mt-3 text-[12px] text-mute">{t(`lb.hint.${k}`)}</p>
      {k === "london" && <LondonForwardLine symbol={symbol} />}
    </section>
  );
}

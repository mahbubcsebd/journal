"use client";

import { useEffect, useRef } from "react";
import { fmt } from "./format";
import type { SessionBreakout } from "./londonBreakout";
import { useT } from "./settings";
import { useDeskNotify } from "./useConfirmAlert";

interface Input {
  symbol: string;
  read: SessionBreakout | null;
  digits: number;
  /** replay or news block: never say "enter now" */
  muted: boolean;
  push(text: string): void;
}

/**
 * Alerts for the London breakout — the one strategy with a tested edge, so it is the
 * only one that raises alerts (the New York breakout has no edge and stays silent).
 * Two alerts per day: a "window open, watch for the break" heads-up when the range is
 * set, and the "enter now" when a fresh signal fires. Each fires once per day/kind.
 */
export function useBreakoutAlert({ symbol, read, digits, muted, push }: Input) {
  const notify = useDeskNotify(push);
  const t = useT();
  const announced = useRef(new Set<string>());

  useEffect(() => {
    // Only the proven edge (London breakout) alerts; NY is unproven and stays silent.
    if (!read || read.kind !== "london" || muted) return;
    const day = Math.floor(read.tradeFrom / 86400);
    const name = t(`lb.title.${read.kind}`);

    // Heads-up: the Asian range is set and the London window is open — watch for the break.
    if (read.status === "waiting") {
      const id = `${symbol}:${read.kind}:window:${day}`;
      if (!announced.current.has(id)) {
        announced.current.add(id);
        notify(t("alert.breakoutWindow", { tag: symbol, name, high: fmt(read.high, digits), low: fmt(read.low, digits) }));
      }
    }

    // Enter now: a fresh signal just fired.
    const trade = read.trade;
    if (trade && read.fresh) {
      const id = `${symbol}:${read.kind}:signal:${trade.signalTime}`;
      if (!announced.current.has(id)) {
        announced.current.add(id);
        notify(
          t(trade.dir === "bull" ? "alert.breakoutBuy" : "alert.breakoutSell", {
            tag: symbol,
            name,
            price: fmt(trade.entry, digits),
            stop: fmt(trade.stop, digits),
            target: fmt(trade.target, digits),
          }),
        );
      }
    }
  }, [symbol, read, digits, muted, notify, t]);
}

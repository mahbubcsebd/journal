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

/** Alerts once per day and kind when a session breakout signal fires (only while it is still fresh). */
export function useBreakoutAlert({ symbol, read, digits, muted, push }: Input) {
  const notify = useDeskNotify(push);
  const t = useT();
  const announced = useRef(new Set<string>());

  useEffect(() => {
    const trade = read?.trade;
    if (!trade || !read.fresh || muted) return;
    const id = `${symbol}:${read.kind}:${trade.signalTime}`;
    if (announced.current.has(id)) return;
    announced.current.add(id);
    notify(
      t(trade.dir === "bull" ? "alert.breakoutBuy" : "alert.breakoutSell", {
        tag: symbol,
        name: t(`lb.title.${read.kind}`),
        price: fmt(trade.entry, digits),
        stop: fmt(trade.stop, digits),
        target: fmt(trade.target, digits),
      }),
    );
  }, [symbol, read, digits, muted, notify, t]);
}

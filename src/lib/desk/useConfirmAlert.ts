"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ConfirmEntry } from "./confirmEntry";
import { fmt, tfLabel } from "./format";
import { useSettings, useT } from "./settings";
import type { Setup, TF } from "./types";
import { beep } from "./useAlerts";

interface Input {
  symbol: string;
  tf: TF;
  setup: Setup | null;
  confirm: ConfirmEntry | null;
  digits: number;
  /** replay or news block: never say "enter now" */
  muted: boolean;
  push(text: string): void;
}

/** Toast, browser notification and sound for one "enter now" text, as the alert settings allow. */
export function useDeskNotify(push: (text: string) => void) {
  const { s } = useSettings();
  return useCallback(
    (text: string) => {
      if (s.alertToast) push(text);
      if (s.alertNotify && "Notification" in window && Notification.permission === "granted") new Notification("SMC Desk", { body: text });
      if (s.alertSound) beep();
    },
    [push, s.alertToast, s.alertNotify, s.alertSound],
  );
}

/** Alerts once when the Confirm entry of the current setup turns into "enter now". */
export function useConfirmAlert({ symbol, tf, setup, confirm, digits, muted, push }: Input) {
  const notify = useDeskNotify(push);
  const t = useT();
  const seen = useRef<{ key: string; ready: boolean } | null>(null);
  const announced = useRef(new Set<string>());

  useEffect(() => {
    if (!setup || !confirm || muted) return;
    const key = `${symbol}:${tf}:${setup.obId}`;
    const plan = confirm.status === "confirmed" ? confirm.plan : null;
    const before = seen.current;
    seen.current = { key, ready: plan !== null };
    // First reading of a setup: remember it, but do not alert.
    if (!plan || !before || before.key !== key || before.ready) return;
    const id = `${key}:${plan.stop}`;
    if (announced.current.has(id)) return;
    announced.current.add(id);
    const text = t(setup.dir === "bull" ? "alert.confirmBuy" : "alert.confirmSell", {
      tag: `${symbol} ${tfLabel(tf)}`,
      price: fmt(plan.entry, digits),
      stop: fmt(plan.stop, digits),
    });
    notify(text);
  }, [symbol, tf, setup, confirm, digits, muted, notify, t]);
}

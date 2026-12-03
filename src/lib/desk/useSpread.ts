"use client";

import { useEffect, useState } from "react";
import { api } from "./format";

const POLL_MS = 10_000;

/** Live ask - bid in price units; null while unknown (old bridge, offline, replay). */
export function useSpread(symbol: string, enabled: boolean): number | null {
  const [reading, setReading] = useState<{ symbol: string; spread: number | null } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const read = () =>
      api<{ spread: number | null }>(`/api/spread?symbol=${encodeURIComponent(symbol)}`)
        .then((r) => active && setReading({ symbol, spread: r.spread }))
        // An old reading must not pass the check while the bridge is unreachable.
        .catch(() => active && setReading({ symbol, spread: null }));
    void read();
    const id = window.setInterval(read, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [symbol, enabled]);

  return enabled && reading?.symbol === symbol ? reading.spread : null;
}

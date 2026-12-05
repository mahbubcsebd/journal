"use client";

import { useEffect, useState } from "react";
import { api, fmtR } from "@/lib/desk/format";
import { useT } from "@/lib/desk/settings";
import type { ForwardReport } from "@/lib/desk/types";

/**
 * One compact line on the London breakout panel: its live paper record (M15) since
 * go-live, so the proven edge's real forward result sits where the user acts. The
 * full breakdown is on the Journal tab (ForwardPanel). Cached module-wide so the
 * brief re-rendering does not refetch.
 */

const TTL = 5 * 60_000;
const cache = new Map<string, { at: number; data: ForwardReport | null }>();

async function loadForward(symbol: string): Promise<ForwardReport | null> {
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  try {
    const data = await api<ForwardReport>(`/api/forward?symbol=${encodeURIComponent(symbol)}&tf=M15`);
    cache.set(symbol, { at: Date.now(), data });
    return data;
  } catch {
    cache.set(symbol, { at: Date.now(), data: null });
    return null;
  }
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export default function LondonForwardLine({ symbol }: { symbol: string }) {
  const t = useT();
  const [report, setReport] = useState<ForwardReport | null>(null);

  useEffect(() => {
    let alive = true;
    loadForward(symbol).then((d) => {
      if (alive) setReport(d);
    });
    return () => {
      alive = false;
    };
  }, [symbol]);

  const s = report?.result.stats;
  if (!s) return null;
  if (s.trades === 0) return <p className="mt-2 text-[12px] text-mute">{t("lb.forward.none")}</p>;

  const tone = s.totalR > 0 ? "text-jade" : s.totalR < 0 ? "text-coral" : "text-mute";
  return (
    <p className="mt-2 text-[12px] text-mute">
      {t("lb.forward.label")}{" "}
      <span className="tabular-nums text-ink">{t("lb.forward.stats", { n: s.trades, win: pct(s.winRate) })}</span>{" "}
      <span className={`tabular-nums font-medium ${tone}`}>{fmtR(s.totalR)}</span>
    </p>
  );
}

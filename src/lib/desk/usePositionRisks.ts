"use client";

import { useMemo } from "react";
import { positionRisk, type PositionRisk } from "./positionRisk";
import { useSettings } from "./settings";
import type { OpenPosition } from "./types";
import { matchesSymbol } from "./useAccount";
import { useSymbolInfo } from "./useSymbolInfo";

/** Risk of each open position on `symbol` against the per-trade limit in settings. */
export function usePositionRisks(positions: readonly OpenPosition[], symbol: string) {
  const { s } = useSettings();
  const info = useSymbolInfo(symbol);
  const limit = (s.balance * s.riskPct) / 100;
  return useMemo(() => {
    const rows = positions
      .filter((p) => matchesSymbol(p.symbol, symbol))
      .map((p): { position: OpenPosition; risk: PositionRisk } => ({ position: p, risk: positionRisk(p, s.balance, limit, info) }));
    return { rows, limit, overRisk: rows.some((r) => r.risk.over) };
  }, [positions, symbol, s.balance, limit, info]);
}

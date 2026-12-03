import type { DatGroup, DatResult } from "./dat";
import type { PreTradeItem } from "./positionRisk";
import type { TradeSnapshot } from "./types";

interface Input {
  entryMode: TradeSnapshot["entryMode"];
  items: readonly PreTradeItem[];
  dat: DatResult | null;
  spreadShare: number | null;
}

/** The conditions at the moment a trade is saved. */
export function buildSnapshot({ entryMode, items, dat, spreadShare }: Input): TradeSnapshot {
  const ok = (key: PreTradeItem["key"]) => items.some((i) => i.key === key && i.ok);
  const group = (g: DatGroup) => dat!.items.filter((i) => i.group === g).every((i) => i.ok);
  const hasSpread = items.some((i) => i.key === "spread");
  return {
    entryMode,
    checks: { trend: ok("trend"), confirm: ok("confirm"), lot: ok("lot"), news: ok("news"), ...(hasSpread ? { spread: ok("spread") } : {}) },
    ...(dat ? { dat: { d: group("D"), a: group("A"), t: group("T") }, datVerdict: dat.verdict } : {}),
    ...(dat?.trigger ? { pattern: dat.trigger.kind } : {}),
    ...(spreadShare !== null ? { spreadPct: spreadShare } : {}),
  };
}

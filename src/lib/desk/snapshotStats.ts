import type { JournalTrade, TradeSnapshot } from "./types";

/** Below this a win rate is mostly luck. */
export const MIN_SAMPLE = 30;

export type ConditionKey = "trend" | "confirm" | "lot" | "news" | "spread" | "datD" | "datA" | "datT" | "confirmMode";

export interface SideStats {
  trades: number;
  winRate: number;
  /** average result in R */
  avgR: number;
}

export interface ConditionRow {
  key: ConditionKey;
  met: SideStats;
  notMet: SideStats;
}

const CONDITIONS: Record<ConditionKey, (s: TradeSnapshot) => boolean | undefined> = {
  trend: (s) => s.checks.trend,
  confirm: (s) => s.checks.confirm,
  lot: (s) => s.checks.lot,
  news: (s) => s.checks.news,
  spread: (s) => s.checks.spread,
  datD: (s) => s.dat?.d,
  datA: (s) => s.dat?.a,
  datT: (s) => s.dat?.t,
  confirmMode: (s) => s.entryMode === "confirm",
};

type Finished = JournalTrade & { snapshot: TradeSnapshot; resultR: number };

const isFinished = (t: JournalTrade): t is Finished =>
  t.snapshot !== undefined && typeof t.resultR === "number" && (t.status === "won" || t.status === "lost" || t.status === "closed");

function side(trades: readonly Finished[]): SideStats {
  const n = trades.length;
  if (!n) return { trades: 0, winRate: 0, avgR: 0 };
  return { trades: n, winRate: trades.filter((t) => t.resultR > 0).length / n, avgR: trades.reduce((sum, t) => sum + t.resultR, 0) / n };
}

/** Result of finished trades with each saved condition met and not met. */
export function conditionStats(trades: readonly JournalTrade[]): { total: number; rows: ConditionRow[] } {
  const done = trades.filter(isFinished);
  const rows = (Object.keys(CONDITIONS) as ConditionKey[])
    .map((key) => {
      const read = CONDITIONS[key];
      return { key, met: side(done.filter((t) => read(t.snapshot) === true)), notMet: side(done.filter((t) => read(t.snapshot) === false)) };
    })
    .filter((r) => r.met.trades + r.notMet.trades > 0);
  return { total: done.length, rows };
}

import { analyze } from './analysis/engine.js';
import type { BacktestResult, BacktestStats, BacktestTrade, Candle, Grade, Setup, TF } from './types.js';

/**
 * Walk-forward backtest of the setup rules.
 *
 * At every candle close the engine only sees candles up to that close (no
 * look-ahead). A new setup becomes a limit order at the zone edge. Conservative
 * fills: if stop and target are both inside one candle, it counts as a loss.
 * The higher-timeframe check is not replayed here.
 */

const WINDOW = 500;
const MAX_WAIT_BARS = 60;

function summarize(trades: BacktestTrade[], cancelled: number): BacktestStats {
  const wins = trades.filter((t) => t.resultR > 0);
  const losses = trades.filter((t) => t.resultR <= 0);
  const totalR = trades.reduce((s, t) => s + t.resultR, 0);
  const gain = wins.reduce((s, t) => s + t.resultR, 0);
  const loss = -losses.reduce((s, t) => s + t.resultR, 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdownR = 0;
  for (const t of trades) {
    equity += t.resultR;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
  }
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    totalR,
    avgR: trades.length ? totalR / trades.length : 0,
    profitFactor: loss > 0 ? gain / loss : null,
    maxDrawdownR,
    cancelled,
  };
}

export async function backtest(candles: Candle[], symbol: string, tf: TF, digits: number): Promise<BacktestResult> {
  const n = candles.length;
  const trades: BacktestTrade[] = [];
  const used = new Set<string>();
  let cancelled = 0;
  let pending: { setup: Setup; index: number } | null = null;
  let open: { setup: Setup; signalTime: number; entryTime: number } | null = null;

  const start = Math.min(120, Math.max(60, n - 1));
  for (let i = start; i < n; i++) {
    const k = candles[i];

    if (open) {
      const { setup: s } = open;
      const long = s.dir === 'bull';
      const stopHit = long ? k.low <= s.stop : k.high >= s.stop;
      const targetHit = long ? k.high >= s.target : k.low <= s.target;
      if (stopHit || targetHit) {
        trades.push({
          dir: s.dir,
          grade: s.grade,
          entry: s.entry,
          stop: s.stop,
          target: s.target,
          rr: s.rr,
          signalTime: open.signalTime,
          entryTime: open.entryTime,
          exitTime: k.time,
          resultR: stopHit ? -1 : s.rr,
        });
        open = null;
      }
    } else if (pending) {
      const { setup: s } = pending;
      const long = s.dir === 'bull';
      const touched = long ? k.low <= s.entry : k.high >= s.entry;
      if (touched) {
        open = { setup: s, signalTime: candles[pending.index].time, entryTime: k.time };
        pending = null;
        if (long ? k.low <= s.stop : k.high >= s.stop) {
          trades.push({
            dir: s.dir,
            grade: s.grade,
            entry: s.entry,
            stop: s.stop,
            target: s.target,
            rr: s.rr,
            signalTime: open.signalTime,
            entryTime: k.time,
            exitTime: k.time,
            resultR: -1,
          });
          open = null;
        }
      } else if ((long ? k.high >= s.target : k.low <= s.target) || i - pending.index > MAX_WAIT_BARS) {
        pending = null;
        cancelled++;
      }
    }

    if (!open && !pending) {
      const a = analyze(candles.slice(Math.max(0, i - WINDOW + 1), i + 1), { symbol, tf });
      if (a.setup && !a.setup.tapped && !used.has(a.setup.obId)) {
        used.add(a.setup.obId);
        pending = { setup: a.setup, index: i };
      }
    }
    // Let live ticks through while a long run is computing.
    if (i % 40 === 0) await new Promise((r) => setImmediate(r));
  }

  const grades: Grade[] = ['A', 'B', 'C'];
  return {
    symbol,
    tf,
    digits,
    candles: n,
    from: candles[0]?.time ?? 0,
    to: candles[n - 1]?.time ?? 0,
    stats: summarize(trades, cancelled),
    byGrade: Object.fromEntries(grades.map((g) => [g, summarize(trades.filter((t) => t.grade === g), 0)])) as Record<Grade, BacktestStats>,
    trades,
  };
}

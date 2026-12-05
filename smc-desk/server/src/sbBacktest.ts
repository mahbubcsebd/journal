/**
 * Standalone Silver Bullet backtest runner — for the PC with the live MT5 data.
 *
 *   npm --prefix server run sb                   # XAUUSD, M5 + M15, spread 0
 *   npm --prefix server run sb -- --spread 0.2   # gold-realistic spread (price units)
 *   npm --prefix server run sb -- --count 60000  # pull more history (Silver Bullet is <= 1 trade/day)
 *   npm --prefix server run sb -- --symbol XAUUSD --tfs M5,M15 --killzone
 *
 * Silver Bullet takes at most one trade per day, so a verdict needs long history:
 * aim for >= 30 trades. M5 ~288 candles/day, M15 ~96 — so for ~120 trading days use
 * --count 35000 (M5) or --count 12000 (M15). The MT5 bridge caps how far back it goes.
 *
 * Prints the Silver Bullet next to the London breakout (the one proven edge) on the
 * SAME candles, so the two are directly comparable. Copy the numbers back to compare.
 */
import { londonBreakout, nyBreakout } from './breakout.js';
import { silverBullet } from './analysis/silverBullet.js';
import { createProvider } from './providers/index.js';
import { HISTORY, syncCandles } from './stream.js';
import type { BacktestConfig, BacktestStats, DatVariantResult, TF } from './types.js';
import { TIMEFRAMES } from './types.js';

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const symbol = arg('symbol', 'XAUUSD')!;
const tfs = (arg('tfs', 'M5,M15')!.split(',').map((s) => s.trim()) as TF[]).filter((t) => TIMEFRAMES.includes(t));
const config: Partial<BacktestConfig> = {
  spread: Number(arg('spread', '0')),
  commissionR: Number(arg('commission', '0')),
  killzone: flag('killzone'),
};
const count = Number(arg('count', String(HISTORY)));

const pad = (s: string | number, n: number) => String(s).padStart(n);
const pct = (x: number) => `${Math.round(x * 100)}%`;

function row(label: string, s: BacktestStats): string {
  return [
    label.padEnd(20),
    pad(s.trades, 7),
    pad(pct(s.winRate), 6),
    pad(s.totalR.toFixed(1), 9),
    pad(s.expectancy.toFixed(2), 7),
    pad(s.profitFactor === null ? '-' : s.profitFactor.toFixed(2), 6),
    pad(s.maxDrawdownR.toFixed(1), 7),
  ].join(' ');
}

function header(): string {
  return ['strategy'.padEnd(20), pad('trades', 7), pad('win', 6), pad('totalR', 9), pad('exp', 7), pad('PF', 6), pad('maxDD', 7)].join(' ');
}

async function main() {
  const provider = createProvider();
  console.log(`\nSilver Bullet backtest — ${symbol}  (source: ${provider.name}, spread: ${config.spread}, commission: ${config.commissionR}R${config.killzone ? ', killzone only' : ''})`);
  if (provider.name === 'mock') {
    console.log('WARNING: DATA_SOURCE is "mock" (random candles). Set DATA_SOURCE=mt5 with the bridge running for a real verdict.\n');
  }

  for (const tf of tfs) {
    const candles = (await syncCandles(provider, symbol, tf, count)).slice(0, -1);
    const from = candles[0]?.time ? new Date(candles[0].time * 1000).toISOString().slice(0, 10) : '?';
    const to = candles.at(-1)?.time ? new Date(candles.at(-1)!.time * 1000).toISOString().slice(0, 10) : '?';
    const results: [string, DatVariantResult][] = [
      ['Silver Bullet', silverBullet(candles, tf, { config })],
      ['London breakout', londonBreakout(candles, tf, { config })],
      ['NY breakout', nyBreakout(candles, tf, { config })],
    ];
    console.log(`\n=== ${tf} ===  ${candles.length} candles, ${from} → ${to}`);
    console.log(header());
    for (const [label, r] of results) console.log(row(label, r.stats));
    const sb = results[0][1];
    console.log(`Silver Bullet recent 30% totalR: ${sb.recent.stats.totalR.toFixed(1)}  (${sb.recent.stats.trades} trades)`);
  }
  console.log('\nVerdict rule: trust it only with >= 30 trades AND positive totalR, expectancy and PF on BOTH the full and recent windows.\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

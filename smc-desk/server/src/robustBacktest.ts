/**
 * Breakout robustness runner — is the session-breakout edge real, or just curve-fit
 * to XAUUSD over one window? Run on the PC with live MT5 data:
 *
 *   npm --prefix server run robust
 *   npm --prefix server run robust -- --symbols XAUUSD,EURUSD,GBPUSD --tfs M5,M15,H1
 *   npm --prefix server run robust -- --count 40000 --targets 1.5,2,2.5,3
 *
 * For every symbol × timeframe it prints London and NY breakout at each target R, with
 * the FULL window and the OUT-OF-SAMPLE recent 30% side by side. The breakouts fit no
 * parameters, so the recent 30% is a clean forward test (no look-ahead, nothing tuned).
 *
 * Read it as: an edge you can trust is POSITIVE across most of the target grid, on
 * BOTH windows, and on MORE THAN ONE symbol. An edge at a single cell is noise.
 */
import 'dotenv/config';
import { londonBreakout, nyBreakout, type BreakoutOptions } from './breakout.js';
import { createProvider } from './providers/index.js';
import { syncCandles } from './stream.js';
import type { BacktestConfig, BacktestStats, DatVariantResult, TF } from './types.js';
import { TIMEFRAMES } from './types.js';

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}
const list = (name: string, fallback: string) => arg(name, fallback)!.split(',').map((s) => s.trim()).filter(Boolean);

/** Rough realistic spreads in price units; override uniformly with --spread. */
const DEFAULT_SPREAD: Record<string, number> = { XAUUSD: 0.2, EURUSD: 0.0001, GBPUSD: 0.0001, USDJPY: 0.01 };
function spreadFor(symbol: string): number {
  const override = arg('spread');
  if (override !== undefined) return Number(override);
  return DEFAULT_SPREAD[symbol.toUpperCase()] ?? 0;
}

const symbols = list('symbols', 'XAUUSD,EURUSD,GBPUSD');
const tfs = list('tfs', 'M5,M15,H1').filter((t) => TIMEFRAMES.includes(t as TF)) as TF[];
const targets = list('targets', '1.5,2,2.5,3').map(Number);
const count = Number(arg('count', '40000'));
const commissionR = Number(arg('commission', '0'));

const pad = (s: string | number, n: number) => String(s).padStart(n);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const tone = (r: number) => (r > 0 ? '+' : ''); // sign only; terminals vary on colour

function cell(s: BacktestStats): string {
  // trades / win% / totalR / PF
  return `${pad(s.trades, 4)} ${pad(pct(s.winRate), 4)} ${pad(tone(s.totalR) + s.totalR.toFixed(1), 7)} ${pad(s.profitFactor === null ? '-' : s.profitFactor.toFixed(2), 5)}`;
}

function line(label: string, r: DatVariantResult): string {
  return `${label.padEnd(16)} | full ${cell(r.stats)} | oos30 ${cell(r.recent.stats)}`;
}

async function main() {
  const provider = createProvider();
  console.log(`\nBreakout robustness — source: ${provider.name}, targets ${targets.join('/')}R, commission ${commissionR}R`);
  if (provider.name === 'mock') {
    throw new Error('DATA_SOURCE is "mock" (random candles). Set DATA_SOURCE=mt5 with the bridge running.');
  }
  console.log('cols: trades  win%  totalR  PF   (full window | out-of-sample recent 30%)\n');

  for (const symbol of symbols) {
    const spread = spreadFor(symbol);
    for (const tf of tfs) {
      let candles;
      try {
        candles = (await syncCandles(provider, symbol, tf, count)).slice(0, -1);
      } catch (err) {
        console.log(`### ${symbol} ${tf}: FETCH FAILED — ${(err as Error).message}\n`);
        continue;
      }
      if (candles.length < 240) {
        console.log(`### ${symbol} ${tf}: only ${candles.length} candles, skipped\n`);
        continue;
      }
      const from = new Date(candles[0].time * 1000).toISOString().slice(0, 10);
      const to = new Date(candles.at(-1)!.time * 1000).toISOString().slice(0, 10);
      console.log(`### ${symbol} ${tf}  (${candles.length} candles ${from}→${to}, spread ${spread})`);
      for (const targetR of targets) {
        const opt: BreakoutOptions = { config: { spread, commissionR } as Partial<BacktestConfig>, targetR };
        console.log('  ' + line(`London ${targetR}R`, londonBreakout(candles, tf, opt)));
        console.log('  ' + line(`NewYork ${targetR}R`, nyBreakout(candles, tf, opt)));
      }
      console.log('');
    }
  }
  console.log('Trust rule: positive totalR AND PF>1 across MOST targets, on BOTH windows, on MORE THAN ONE symbol.\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

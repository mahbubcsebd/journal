/**
 * Swing-edge research runner — does a higher-timeframe (H4/D1) breakout have a
 * real, out-of-sample edge, or is there simply no proven swing strategy here?
 * Run on the PC with live MT5 data (the mock provider is random and useless):
 *
 *   npm --prefix server run swing
 *   npm --prefix server run swing -- --symbols XAUUSD,EURUSD,GBPUSD --tfs H4,D1
 *   npm --prefix server run swing -- --lookbacks 10,20,55 --targets 1.5,2,3 --stop mid,opp
 *   npm --prefix server run swing -- --count 8000 --commission 0.05
 *
 * It tests the Donchian channel breakout (the classic Turtle swing rule): a close
 * beyond the prior-N-bar high/low, enter next open, stop at the channel middle (or
 * the opposite band), fixed R target. Breakouts fit no parameters beyond the
 * lookback, so the recent 30% is a clean out-of-sample test.
 *
 * Read it the same way as the intraday robustness run: an edge you can TRUST is
 * positive totalR AND PF>1 across MOST of the lookback×target grid, on BOTH the
 * full and the out-of-sample window, and on MORE THAN ONE symbol. A single green
 * cell is noise. Forex edges are thin — rerun with a realistic --commission before
 * trusting anything.
 */
import 'dotenv/config';
import { createProvider } from './providers/index.js';
import { syncCandles } from './stream.js';
import { donchianBreakout, type SwingOptions } from './swingBreakout.js';
import type { BacktestConfig, BacktestStats, DatVariantResult, TF } from './types.js';
import { TF_SECONDS, TIMEFRAMES } from './types.js';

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
const tfs = list('tfs', 'H4,D1').filter((t) => TIMEFRAMES.includes(t as TF) && TF_SECONDS[t as TF] >= TF_SECONDS.H4) as TF[];
const lookbacks = list('lookbacks', '10,20,55').map(Number);
const targets = list('targets', '1.5,2,3').map(Number);
const stopModes = list('stop', 'mid') as ('mid' | 'opp')[];
const maxHold = Number(arg('hold', '0'));
const count = Number(arg('count', '8000'));
const commissionR = Number(arg('commission', '0'));

const pad = (s: string | number, n: number) => String(s).padStart(n);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const sign = (r: number) => (r > 0 ? '+' : '');

function cell(s: BacktestStats): string {
  // trades / win% / totalR / PF
  return `${pad(s.trades, 4)} ${pad(pct(s.winRate), 4)} ${pad(sign(s.totalR) + s.totalR.toFixed(1), 7)} ${pad(s.profitFactor === null ? '-' : s.profitFactor.toFixed(2), 5)}`;
}

function line(label: string, r: DatVariantResult): string {
  return `${label.padEnd(18)} | full ${cell(r.stats)} | oos30 ${cell(r.recent.stats)}`;
}

async function main() {
  const provider = createProvider();
  console.log(`\nSwing breakout research (Donchian) — source: ${provider.name}, lookbacks ${lookbacks.join('/')}, targets ${targets.join('/')}R, stop ${stopModes.join('/')}, commission ${commissionR}R`);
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
      if (candles.length < 120) {
        console.log(`### ${symbol} ${tf}: only ${candles.length} candles, skipped\n`);
        continue;
      }
      const from = new Date(candles[0].time * 1000).toISOString().slice(0, 10);
      const to = new Date(candles.at(-1)!.time * 1000).toISOString().slice(0, 10);
      console.log(`### ${symbol} ${tf}  (${candles.length} candles ${from}→${to}, spread ${spread})`);
      for (const stopMode of stopModes) {
        for (const lookback of lookbacks) {
          for (const targetR of targets) {
            const opt: SwingOptions = { lookback, targetR, stopMode, maxHoldBars: maxHold, config: { spread, commissionR } as Partial<BacktestConfig> };
            console.log('  ' + line(`Donchian ${lookback}/${targetR}R ${stopMode}`, donchianBreakout(candles, tf, opt)));
          }
        }
      }
      console.log('');
    }
  }
  console.log('Trust rule: positive totalR AND PF>1 across MOST of the grid, on BOTH windows, on MORE THAN ONE symbol. Rerun with a realistic --commission.\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

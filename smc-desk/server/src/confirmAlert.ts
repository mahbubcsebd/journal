import { atrSeries, type CandlePattern } from './dat/candlePatterns.js';
import { CONFIRM_BARS, confirmationAt } from './smcConfirmBacktest.js';
import type { Analysis, Candle, Setup } from './types.js';

const SCAN = 300;
const STOP_BUFFER_ATR = 0.1;

export interface Confirmation {
  setup: Setup;
  trigger: CandlePattern;
  stop: number;
  /** identifies this setup and confirmation candle */
  key: string;
}

/**
 * The setup's confirmation candle, only when it is the last closed candle.
 * Same rule as the desk's Confirm entry mode (web src/lib/desk/confirmEntry.ts).
 */
export function confirmedNow(a: Analysis, closed: readonly Candle[]): Confirmation | null {
  const setup = a.setup;
  if (!setup) return null;
  const candles = closed.slice(-SCAN);
  const since = a.orderBlocks.find((o) => o.id === setup.obId)?.createdTime ?? 0;
  const long = setup.dir === 'bull';
  const touch = candles.findIndex((c) => c.time > since && (long ? c.low <= setup.zoneTop : c.high >= setup.zoneBottom));
  const last = candles.length - 1;
  if (touch < 0 || last - touch > CONFIRM_BARS) return null;
  const atr = atrSeries(candles);
  for (let i = touch; i <= last; i++) {
    if (long ? candles[i].low <= setup.stop : candles[i].high >= setup.stop) return null;
    const trigger = confirmationAt(candles, i, setup, atr[i]);
    if (!trigger) continue;
    if (i < last) return null;
    const buffer = STOP_BUFFER_ATR * atr[i];
    const stop = long ? trigger.low - buffer : trigger.high + buffer;
    return { setup, trigger, stop, key: `${setup.obId}:${candles[i].time}` };
  }
  return null;
}

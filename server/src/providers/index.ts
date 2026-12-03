import type { AccountSnapshot, Candle, SymbolInfo, TF } from '../types.js';
import { MockProvider } from './mock.js';
import { Mt5Provider } from './mt5.js';

export interface Provider {
  readonly name: 'mock' | 'mt5';
  readonly symbols: string[];
  getDigits(symbol: string): Promise<number>;
  /** `fresh` skips any cache, for the live spread */
  getSymbolInfo(symbol: string, fresh?: boolean): Promise<SymbolInfo>;
  getAccountSnapshot(days?: number): Promise<AccountSnapshot>;
  /** Oldest first; the last candle is the one still forming. */
  getCandles(symbol: string, tf: TF, count: number): Promise<Candle[]>;
  /** Calls back with the forming candle (and each candle once more when it closes). */
  subscribe(symbol: string, tf: TF, cb: (c: Candle) => void): () => void;
}

export function createProvider(): Provider {
  const source = (process.env.DATA_SOURCE ?? 'mock').toLowerCase();
  if (source === 'mt5') {
    const url = (process.env.MT5_BRIDGE_URL ?? 'http://127.0.0.1:8765').replace(/\/$/, '');
    const symbols = (process.env.SYMBOLS ?? 'XAUUSD,EURUSD,GBPUSD')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return new Mt5Provider(url, symbols);
  }
  return new MockProvider();
}

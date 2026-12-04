import { bridgeAccountResponseSchema, bridgeCandlesResponseSchema, bridgeSymbolInfoResponseSchema, formatZodError } from '../schemas.js';
import type { AccountSnapshot, Candle, SymbolInfo, TF } from '../types.js';
import type { Provider } from './index.js';

/**
 * Live data from MetaTrader 5 (Exness) through bridge/mt5_bridge.py.
 * The bridge runs on the same Windows PC as the MT5 terminal.
 */

const POLL_MS = 1000;
const SYMBOL_INFO_TTL_MS = 30_000;
const ACCOUNT_TTL_MS = 1500;
/** Log once after this many failed polls in a row, not on every one. */
const FAILURES_BEFORE_WARN = 5;

export class Mt5Provider implements Provider {
  readonly name = 'mt5' as const;
  readonly symbols: string[];
  private digits = new Map<string, number>();
  private symbolInfoCache = new Map<string, { at: number; info: SymbolInfo }>();
  private accountCache = new Map<number, { at: number; snapshot: AccountSnapshot }>();

  constructor(
    private readonly bridgeUrl: string,
    symbols: string[],
  ) {
    this.symbols = symbols;
  }

  private async fetchCandles(symbol: string, tf: TF, count: number): Promise<Candle[]> {
    let res: Response;
    try {
      res = await fetch(`${this.bridgeUrl}/candles?symbol=${encodeURIComponent(symbol)}&tf=${tf}&count=${count}`, {
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error(
        `MT5 bridge is not reachable at ${this.bridgeUrl}. Open MetaTrader 5, log in, then run "python bridge/mt5_bridge.py".`,
      );
    }
    const parsed = bridgeCandlesResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      throw new Error(`Invalid MT5 bridge payload: ${formatZodError(parsed.error)}`);
    }
    if ('error' in parsed.data) throw new Error(parsed.data.error);
    if (!res.ok) throw new Error(`MT5 bridge returned ${res.status}`);
    this.digits.set(symbol, parsed.data.digits);
    return parsed.data.candles.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));
  }

  async getDigits(symbol: string) {
    if (!this.digits.has(symbol)) await this.fetchCandles(symbol, 'M1', 1);
    return this.digits.get(symbol) ?? 2;
  }

  async getSymbolInfo(symbol: string, fresh = false): Promise<SymbolInfo> {
    const cached = this.symbolInfoCache.get(symbol);
    if (!fresh && cached && Date.now() - cached.at < SYMBOL_INFO_TTL_MS) return cached.info;
    let res: Response;
    try {
      res = await fetch(`${this.bridgeUrl}/symbol_info?symbol=${encodeURIComponent(symbol)}`, {
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error(`MT5 bridge is not reachable at ${this.bridgeUrl}.`);
    }
    const parsed = bridgeSymbolInfoResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      throw new Error(`Invalid MT5 symbol_info payload: ${formatZodError(parsed.error)}`);
    }
    if ('error' in parsed.data) throw new Error(parsed.data.error);
    if (!res.ok) throw new Error(`MT5 bridge returned ${res.status}`);
    this.digits.set(symbol, parsed.data.digits);
    this.symbolInfoCache.set(symbol, { at: Date.now(), info: parsed.data });
    return parsed.data;
  }

  async getAccountSnapshot(days = 14): Promise<AccountSnapshot> {
    const lookback = Math.max(1, Math.min(Math.round(days), 90));
    const cached = this.accountCache.get(lookback);
    if (cached && Date.now() - cached.at < ACCOUNT_TTL_MS) return cached.snapshot;
    let res: Response;
    try {
      res = await fetch(`${this.bridgeUrl}/account?days=${lookback}`, {
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error(`MT5 bridge is not reachable at ${this.bridgeUrl}.`);
    }
    const parsed = bridgeAccountResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      throw new Error(`Invalid MT5 account payload: ${formatZodError(parsed.error)}`);
    }
    if ('error' in parsed.data) throw new Error(parsed.data.error);
    if (!res.ok) throw new Error(`MT5 bridge returned ${res.status}`);
    const snapshot: AccountSnapshot = {
      ...parsed.data,
      updatedAt: Math.floor(Date.now() / 1000),
    };
    this.accountCache.set(lookback, { at: Date.now(), snapshot });
    return snapshot;
  }

  getCandles(symbol: string, tf: TF, count: number) {
    return this.fetchCandles(symbol, tf, count);
  }

  subscribe(symbol: string, tf: TF, cb: (c: Candle) => void) {
    let busy = false;
    let failures = 0;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        // Last two candles: the one that just closed (final values) and the forming one.
        const latest = await this.fetchCandles(symbol, tf, 2);
        if (failures >= FAILURES_BEFORE_WARN) console.warn(`[MT5] ${symbol} ${tf} feed recovered after ${failures} failed polls`);
        failures = 0;
        for (const candle of latest) cb(candle);
      } catch (err) {
        // Keep polling; the next successful call catches up. Clients flag the frozen price themselves.
        failures += 1;
        if (failures === FAILURES_BEFORE_WARN) console.warn(`[MT5] ${symbol} ${tf} feed stalled: ${(err as Error).message}`);
      } finally {
        busy = false;
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }
}

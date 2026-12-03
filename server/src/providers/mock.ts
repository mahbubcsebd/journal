import type { AccountSnapshot, Candle, SymbolInfo, TF } from '../types.js';
import { TF_SECONDS, TIMEFRAMES } from '../types.js';
import type { Provider } from './index.js';

/**
 * Demo data: a simulated market so the app runs with nothing else installed.
 * Prices are random — never trade from this mode.
 */

const PUBLIC_SYMBOLS = ['XAUUSD', 'EURUSD', 'GBPUSD'];

const SPECS: Record<string, { base: number; sigma: number; digits: number }> = {
  XAUUSD: { base: 4100, sigma: 0.7, digits: 2 },
  EURUSD: { base: 1.16, sigma: 0.00011, digits: 5 },
  GBPUSD: { base: 1.31, sigma: 0.00014, digits: 5 },
  DXY: { base: 102.5, sigma: 0.03, digits: 3 },
  USDJPY: { base: 152.0, sigma: 0.04, digits: 3 },
  USDCHF: { base: 0.88, sigma: 0.00012, digits: 5 },
  AUDUSD: { base: 0.66, sigma: 0.00011, digits: 5 },
  USDCAD: { base: 1.39, sigma: 0.00012, digits: 5 },
  NZDUSD: { base: 0.6, sigma: 0.00011, digits: 5 },
};

const HISTORY_MINUTES = 120 * 24 * 60;
const TICK_MS = 500;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Candle open time. Weeks open on Sunday (as in MT5); months follow the calendar. */
function bucketStart(time: number, tf: TF): number {
  if (tf === 'MN1') {
    const d = new Date(time * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  }
  // Unix epoch was a Thursday; shift so weekly buckets start on Sunday.
  const offset = tf === 'W1' ? 3 * 86400 : 0;
  return Math.floor((time - offset) / TF_SECONDS[tf]) * TF_SECONDS[tf] + offset;
}

class Sim {
  private rand: () => number;
  private series = new Map<TF, Candle[]>();
  private listeners = new Map<TF, Set<(c: Candle) => void>>();
  private drift = 0;
  private regimeLeft = 0;
  private vol = 1;
  private burst = 0;
  private burstDir = 0;
  private price: number;
  private readonly sigma: number;
  private readonly base: number;
  readonly digits: number;

  constructor(symbol: string) {
    const spec = SPECS[symbol];
    this.sigma = spec.sigma;
    this.base = spec.base;
    this.digits = spec.digits;
    this.price = spec.base;
    let seed = 7;
    for (const ch of symbol) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    this.rand = mulberry32(seed);
    for (const tf of TIMEFRAMES) {
      this.series.set(tf, []);
      this.listeners.set(tf, new Set());
    }
    const end = Math.floor(Date.now() / 60000) * 60;
    for (let t = end - HISTORY_MINUTES * 60; t <= end; t += 60) this.pushMinute(t, 5);
  }

  private gauss() {
    const u = Math.max(this.rand(), 1e-9);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rand());
  }

  private round(v: number) {
    const f = 10 ** this.digits;
    return Math.round(v * f) / f;
  }

  /** Advance trend regime / volatility state by one minute. */
  private stepRegime(time: number) {
    if (this.regimeLeft-- <= 0) {
      this.regimeLeft = 120 + this.rand() * 900;
      this.drift = (this.rand() - 0.5) * 2 * 0.12 * this.sigma;
    }
    this.vol = 0.92 * this.vol + 0.08 * (0.6 + this.rand() * 0.9);
    if (this.burst > 0) this.burst--;
    else if (this.rand() < 0.0025) {
      this.burst = 2 + Math.floor(this.rand() * 4);
      this.burstDir = this.rand() < 0.5 ? -1 : 1;
    }
    const hour = Math.floor((time % 86400) / 3600);
    const session = hour >= 7 && hour < 17 ? 1.3 : 0.8;
    const pull = -(this.price - this.base) * 1e-5;
    return {
      mean: this.drift + pull + (this.burst > 0 ? this.burstDir * this.sigma * 1.6 : 0),
      sd: this.sigma * this.vol * session,
    };
  }

  /** Add one M1 candle made of `steps` sub-moves and fold it into every timeframe. */
  private pushMinute(time: number, steps: number) {
    const { mean, sd } = this.stepRegime(time);
    const open = this.round(this.price);
    let high = open;
    let low = open;
    for (let s = 0; s < steps; s++) {
      this.price += mean / steps + (this.gauss() * sd) / Math.sqrt(steps);
      high = Math.max(high, this.price);
      low = Math.min(low, this.price);
    }
    const m1: Candle = { time, open, high: this.round(high), low: this.round(low), close: this.round(this.price) };
    this.fold(m1, true);
  }

  private fold(m1: Candle, isNewMinute: boolean) {
    for (const tf of TIMEFRAMES) {
      const arr = this.series.get(tf)!;
      if (tf === 'M1') {
        if (isNewMinute) arr.push(m1);
        continue;
      }
      const bucket = bucketStart(m1.time, tf);
      const last = arr[arr.length - 1];
      if (!last || bucket > last.time) {
        arr.push({ time: bucket, open: m1.open, high: m1.high, low: m1.low, close: m1.close });
      } else {
        last.high = Math.max(last.high, m1.high);
        last.low = Math.min(last.low, m1.low);
        last.close = m1.close;
      }
    }
  }

  tick() {
    const m1s = this.series.get('M1')!;
    const minute = Math.floor(Date.now() / 60000) * 60;
    let last = m1s[m1s.length - 1];
    while (last.time < minute) {
      const p = this.round(this.price);
      const next: Candle = { time: last.time + 60, open: p, high: p, low: p, close: p };
      this.stepRegime(next.time);
      this.fold(next, true);
      last = next;
    }
    const scale = Math.sqrt(TICK_MS / 60000);
    const hour = Math.floor((minute % 86400) / 3600);
    const session = hour >= 7 && hour < 17 ? 1.3 : 0.8;
    const mean = (this.drift + (this.burst > 0 ? this.burstDir * this.sigma * 1.6 : 0)) * (TICK_MS / 60000);
    this.price += mean + this.gauss() * this.sigma * this.vol * session * scale;
    const p = this.round(this.price);
    last.close = p;
    last.high = Math.max(last.high, p);
    last.low = Math.min(last.low, p);
    this.fold(last, false);
    for (const tf of TIMEFRAMES) {
      const ls = this.listeners.get(tf)!;
      if (!ls.size) continue;
      const arr = this.series.get(tf)!;
      const candle = { ...arr[arr.length - 1] };
      for (const cb of ls) cb(candle);
    }
  }

  get(tf: TF, count: number) {
    return this.series.get(tf)!.slice(-count).map((c) => ({ ...c }));
  }

  on(tf: TF, cb: (c: Candle) => void) {
    this.listeners.get(tf)!.add(cb);
    return () => this.listeners.get(tf)!.delete(cb);
  }
}

export class MockProvider implements Provider {
  readonly name = 'mock' as const;
  readonly symbols = PUBLIC_SYMBOLS;
  private sims = new Map<string, Sim>();

  constructor() {
    setInterval(() => {
      for (const sim of this.sims.values()) sim.tick();
    }, TICK_MS).unref?.();
  }

  private sim(symbol: string) {
    if (!SPECS[symbol]) throw new Error(`Unknown demo symbol ${symbol}`);
    let s = this.sims.get(symbol);
    if (!s) {
      s = new Sim(symbol);
      this.sims.set(symbol, s);
    }
    return s;
  }

  async getDigits(symbol: string) {
    return this.sim(symbol).digits;
  }

  async getSymbolInfo(symbol: string): Promise<SymbolInfo> {
    const digits = this.sim(symbol).digits;
    const isGold = symbol.startsWith('XAU');
    return {
      symbol,
      digits,
      tradeTickValue: 1,
      tradeTickSize: 10 ** -digits,
      tradeContractSize: isGold ? 100 : 100000,
      volumeMin: 0.01,
      volumeMax: 100,
      volumeStep: 0.01,
      currencyProfit: 'USD',
      spread: isGold ? 0.2 : 8 * 10 ** -digits,
    };
  }

  async getAccountSnapshot(): Promise<AccountSnapshot> {
    return {
      account: null,
      positions: [],
      deals: [],
      updatedAt: Math.floor(Date.now() / 1000),
    };
  }

  async getCandles(symbol: string, tf: TF, count: number) {
    return this.sim(symbol).get(tf, count);
  }

  subscribe(symbol: string, tf: TF, cb: (c: Candle) => void) {
    return this.sim(symbol).on(tf, cb);
  }
}

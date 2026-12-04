import type { RequestHandler } from 'express';
import type { Provider } from './providers/index.js';
import { formatZodError, strengthQuerySchema } from './schemas.js';
import type { Candle, CurrencyStrengthRow, StrengthResponse } from './types.js';

export const STRENGTH_PAIRS: readonly string[] = [
  'EURUSD',
  'GBPUSD',
  'AUDUSD',
  'NZDUSD',
  'USDJPY',
  'USDCHF',
  'USDCAD',
  'XAUUSD',
];

const CACHE_TTL_MS = 30_000;
const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Percentage change across the closed lookback window. */
export function pairReturnPct(candles: readonly Candle[], lookback = 24): number | null {
  if (candles.length < 2) return null;
  const end = candles[candles.length - 1].close;
  const startIdx = Math.max(0, candles.length - 1 - lookback);
  const start = candles[startIdx].close;
  if (!(start > 0) || !Number.isFinite(end) || !Number.isFinite(start)) return null;
  return ((end - start) / start) * 100;
}

/**
 * Pure relative currency strength aggregator from closed major FX + XAU pair candles.
 * Averages signed returns for each base/quote currency and normalizes around 50.
 */
export function computeCurrencyStrength(
  candlesByPair: Readonly<Record<string, readonly Candle[]>>,
  lookback = 24,
): CurrencyStrengthRow[] {
  const sums = new Map<string, { total: number; count: number }>();

  const add = (ccy: string, delta: number) => {
    const cur = sums.get(ccy) ?? { total: 0, count: 0 };
    sums.set(ccy, { total: cur.total + delta, count: cur.count + 1 });
  };

  for (const [symbol, candles] of Object.entries(candlesByPair)) {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 6) continue;
    const base = clean.slice(0, 3);
    const quote = clean.slice(3, 6);
    const pct = pairReturnPct(candles, lookback);
    if (pct === null) continue;
    add(base, pct);
    add(quote, -pct);
  }

  const raw = [...sums.entries()].map(([currency, { total, count }]) => ({
    currency,
    avgPct: total / count,
    pairsUsed: count,
  }));
  if (raw.length === 0) return [];

  const scale = Math.max(0.25, ...raw.map((r) => Math.abs(r.avgPct)));
  return raw
    .map((r) => ({
      currency: r.currency,
      score: round1(Math.min(95, Math.max(5, 50 + (r.avgPct / scale) * 45))),
      changePct: round2(r.avgPct),
      pairsUsed: r.pairsUsed,
    }))
    .sort((a, b) => b.score - a.score || a.currency.localeCompare(b.currency));
}

/** Express handler for GET /api/strength. */
export function strengthHandler(provider: Provider): RequestHandler {
  const cache = new Map<string, { at: number; data: StrengthResponse }>();

  return async (req, res) => {
    const parsed = strengthQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const { tf, lookback } = parsed.data;
    const key = `${tf}:${lookback}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      res.json(hit.data);
      return;
    }

    try {
      const entries = await Promise.all(
        STRENGTH_PAIRS.map(async (sym) => {
          try {
            const candles = await provider.getCandles(sym, tf, lookback + 4);
            return [sym, candles.slice(0, -1)] as const;
          } catch {
            return null;
          }
        }),
      );
      const map: Record<string, readonly Candle[]> = {};
      for (const item of entries) {
        if (item) map[item[0]] = item[1];
      }
      const data: StrengthResponse = {
        tf,
        lookback,
        updatedAt: Math.floor(Date.now() / 1000),
        currencies: computeCurrencyStrength(map, lookback),
      };
      cache.set(key, { at: Date.now(), data });
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  };
}


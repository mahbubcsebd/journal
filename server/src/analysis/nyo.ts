import type { Candle, Dir } from '../types.js';
import { utcOffset } from './sessions.js';

export interface NyoLevel {
  price: number;
  fromTime: number;
}

/** DST-aware New York calendar day index (00:00 America/New_York boundaries). */
export function nyDayOf(unixSec: number): number {
  return Math.floor((unixSec + utcOffset('newyork', unixSec)) / 86_400);
}

/**
 * Finds the opening price of the current New York midnight trading day
 * (00:00 America/New_York = 05:00 UTC in EST winter, 04:00 UTC in EDT summer).
 */
export function findNewYorkMidnightOpen(candles: readonly Candle[]): NyoLevel | null {
  if (candles.length === 0) return null;
  const curDay = nyDayOf(candles[candles.length - 1].time);
  let first = candles.length - 1;
  for (let i = candles.length - 2; i >= 0; i--) {
    if (nyDayOf(candles[i].time) !== curDay) break;
    first = i;
  }
  return { price: candles[first].open, fromTime: candles[first].time };
}

/**
 * ICT Power-of-Three midnight open filter:
 * buy setups favour entry at/below NY midnight open; sell setups favour entry at/above it.
 */
export function isAlignedWithNyo(dir: Dir, entryPrice: number, nyoPrice: number): boolean {
  return dir === 'bull' ? entryPrice <= nyoPrice : entryPrice >= nyoPrice;
}


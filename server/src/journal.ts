import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Provider } from './providers/index.js';
import type { Candle, JournalTrade } from './types.js';

/**
 * Paper-trade journal, stored as one JSON file (server/data/journal.json).
 * Open trades are settled by replaying M1 candles since they were saved, so
 * results stay correct even when the app was closed in between.
 */

const DIR = process.env.DATA_DIR ?? path.join(process.cwd(), 'data');
const FILE = path.join(DIR, 'journal.json');
const PENDING_EXPIRY = 48 * 3600;
const MAX_M1 = 20000;

let cache: JournalTrade[] | null = null;

async function load(): Promise<JournalTrade[]> {
  if (cache) return cache;
  try {
    cache = JSON.parse(await readFile(FILE, 'utf8')) as JournalTrade[];
  } catch {
    cache = [];
  }
  return cache;
}

async function save() {
  await mkdir(DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(cache, null, 2));
}

/** Advance one trade through M1 candles. Returns true when something changed. */
export function settle(t: JournalTrade, m1: Candle[]): boolean {
  const long = t.dir === 'bull';
  const before = t.status;
  for (const k of m1) {
    if (k.time < t.createdAt) continue;
    if (t.status === 'pending') {
      if (long ? k.low <= t.entry : k.high >= t.entry) {
        t.status = 'open';
        t.filledAt = k.time;
        // Filled and stopped inside the same minute.
        if (long ? k.low <= t.stop : k.high >= t.stop) {
          t.status = 'lost';
          t.closedAt = k.time;
          t.resultR = -1;
          break;
        }
      } else if ((long ? k.high >= t.target : k.low <= t.target) || k.time - t.createdAt > PENDING_EXPIRY) {
        t.status = 'cancelled';
        t.closedAt = k.time;
        break;
      }
    } else if (t.status === 'open') {
      if (k.time === t.filledAt) continue;
      const stopHit = long ? k.low <= t.stop : k.high >= t.stop;
      const targetHit = long ? k.high >= t.target : k.low <= t.target;
      if (stopHit || targetHit) {
        t.status = stopHit ? 'lost' : 'won';
        t.closedAt = k.time;
        t.resultR = stopHit ? -1 : t.rr;
        break;
      }
    } else break;
  }
  return t.status !== before;
}

export async function listTrades(provider: Provider): Promise<JournalTrade[]> {
  const trades = await load();
  let changed = false;
  const live = trades.filter((t) => t.status === 'pending' || t.status === 'open');
  for (const symbol of new Set(live.map((t) => t.symbol))) {
    try {
      const mine = live.filter((t) => t.symbol === symbol);
      const now = (await provider.getCandles(symbol, 'M1', 1))[0]?.time ?? 0;
      const oldest = Math.min(...mine.map((t) => t.createdAt));
      const count = Math.min(MAX_M1, Math.ceil((now - oldest) / 60) + 5);
      const m1 = await provider.getCandles(symbol, 'M1', Math.max(count, 5));
      for (const t of mine) changed = settle(t, m1) || changed;
    } catch {
      // Data source unavailable: leave these trades as they are.
    }
  }
  if (changed) await save();
  return [...trades].sort((a, b) => b.createdAt - a.createdAt);
}

type NewTrade = Pick<JournalTrade, 'symbol' | 'tf' | 'dir' | 'grade' | 'entry' | 'stop' | 'target' | 'emotion' | 'note'>;

export async function addTrade(provider: Provider, input: NewTrade): Promise<JournalTrade> {
  const trades = await load();
  const { entry, stop, target } = input;
  if (![entry, stop, target].every(Number.isFinite) || entry === stop) throw new Error('Entry, stop and target must be numbers');
  const long = input.dir === 'bull';
  if (long ? !(stop < entry && entry < target) : !(target < entry && entry < stop)) {
    throw new Error(long ? 'A buy needs stop < entry < target' : 'A sell needs target < entry < stop');
  }
  const trade: JournalTrade = {
    id: randomUUID(),
    symbol: input.symbol,
    tf: input.tf,
    dir: input.dir,
    grade: input.grade ?? null,
    entry,
    stop,
    target,
    rr: Math.abs(target - entry) / Math.abs(entry - stop),
    digits: await provider.getDigits(input.symbol),
    createdAt: (await provider.getCandles(input.symbol, 'M1', 1))[0]?.time ?? Math.floor(Date.now() / 1000),
    status: 'pending',
    emotion: input.emotion ?? 'calm',
    note: String(input.note ?? '').slice(0, 2000),
  };
  trades.push(trade);
  await save();
  return trade;
}

export async function updateTrade(id: string, patch: Partial<Pick<JournalTrade, 'note' | 'emotion' | 'status' | 'resultR'>>) {
  const trades = await load();
  const t = trades.find((x) => x.id === id);
  if (!t) throw new Error('Trade not found');
  if (typeof patch.note === 'string') t.note = patch.note.slice(0, 2000);
  if (patch.emotion) t.emotion = patch.emotion;
  // Manual close: the trader ends it early and records the result in R.
  if (patch.status === 'closed' && (t.status === 'pending' || t.status === 'open')) {
    const wasOpen = t.status === 'open';
    t.status = wasOpen ? 'closed' : 'cancelled';
    t.closedAt = Math.floor(Date.now() / 1000);
    if (wasOpen) t.resultR = Number.isFinite(patch.resultR) ? Number(patch.resultR) : 0;
  }
  await save();
  return t;
}

export async function deleteTrade(id: string) {
  const trades = await load();
  const i = trades.findIndex((x) => x.id === id);
  if (i < 0) throw new Error('Trade not found');
  trades.splice(i, 1);
  await save();
}

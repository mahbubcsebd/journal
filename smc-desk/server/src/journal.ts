import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, rowToTrade, runInTx, upsertMt5ClosedTrades, type TradeRow } from './db.js';
import { reconcileClosedPositions } from './mt5JournalSync.js';
import type { Provider } from './providers/index.js';
import type { Candle, JournalTrade } from './types.js';
import { isOwner, OWNER } from './users.js';

/**
 * Paper-trade journal stored in SQLite (`journal_trades` table).
 * Open trades are settled by replaying M1 candles since they were saved, so
 * results stay correct even when the app was closed in between.
 */

const PENDING_EXPIRY = 48 * 3600;
const MAX_M1 = 20000;

/** Advance one trade through M1 candles without mutating the input object. */
export function settle(input: JournalTrade, m1: readonly Candle[]): { trade: JournalTrade; changed: boolean } {
  let trade: JournalTrade = { ...input };
  const long = trade.dir === 'bull';

  for (const k of m1) {
    if (k.time < trade.createdAt) continue;
    if (trade.status === 'pending') {
      if (long ? k.low <= trade.entry : k.high >= trade.entry) {
        trade = { ...trade, status: 'open', filledAt: k.time };
        // Filled and stopped inside the same minute.
        if (long ? k.low <= trade.stop : k.high >= trade.stop) {
          trade = { ...trade, status: 'lost', closedAt: k.time, resultR: -1 };
          break;
        }
      } else if ((long ? k.high >= trade.target : k.low <= trade.target) || k.time - trade.createdAt > PENDING_EXPIRY) {
        trade = { ...trade, status: 'cancelled', closedAt: k.time };
        break;
      }
    } else if (trade.status === 'open') {
      if (k.time === trade.filledAt) continue;
      const stopHit = long ? k.low <= trade.stop : k.high >= trade.stop;
      const targetHit = long ? k.high >= trade.target : k.low <= trade.target;
      if (stopHit || targetHit) {
        trade = {
          ...trade,
          status: stopHit ? 'lost' : 'won',
          closedAt: k.time,
          resultR: stopHit ? -1 : trade.rr,
        };
        break;
      }
    } else break;
  }

  const changed =
    trade.status !== input.status ||
    trade.filledAt !== input.filledAt ||
    trade.closedAt !== input.closedAt ||
    trade.resultR !== input.resultR;
  return { trade, changed };
}

function readAllTrades(db: DatabaseSync, user: string): JournalTrade[] {
  const rows = db
    .prepare('SELECT * FROM journal_trades WHERE user_id = ? ORDER BY created_at DESC')
    .all(user) as unknown as TradeRow[];
  return rows.map((r) => rowToTrade({ ...r }));
}

/** Lists one user's journal. MT5-synced trades come from the owner's account, so only the owner gets them. */
export async function listTrades(provider: Provider, db = getDb(), user: string = OWNER): Promise<JournalTrade[]> {
  if (provider.name === 'mt5' && isOwner(user)) {
    try {
      const snapshot = await provider.getAccountSnapshot(14);
      const synced = reconcileClosedPositions(snapshot.deals, snapshot.positions, provider.symbols);
      upsertMt5ClosedTrades(synced, db);
    } catch {
      // Data source unavailable: keep returning persisted journal rows.
    }
  }
  const trades = readAllTrades(db, user);
  const updates: JournalTrade[] = [];
  const live = trades.filter((t) => t.status === 'pending' || t.status === 'open');

  for (const symbol of new Set(live.map((t) => t.symbol))) {
    try {
      const mine = live.filter((t) => t.symbol === symbol);
      const now = (await provider.getCandles(symbol, 'M1', 1))[0]?.time ?? 0;
      const oldest = Math.min(...mine.map((t) => t.createdAt));
      const count = Math.min(MAX_M1, Math.ceil((now - oldest) / 60) + 5);
      const m1 = await provider.getCandles(symbol, 'M1', Math.max(count, 5));
      for (const t of mine) {
        const res = settle(t, m1);
        if (res.changed) updates.push(res.trade);
      }
    } catch {
      // Data source unavailable: leave these trades as they are.
    }
  }

  if (updates.length > 0) {
    const stmt = db.prepare(`
      UPDATE journal_trades
      SET status = ?, filled_at = ?, closed_at = ?, result_r = ?
      WHERE id = ? AND user_id = ?
    `);
    runInTx(db, () => {
      for (const t of updates) {
        stmt.run(t.status, t.filledAt ?? null, t.closedAt ?? null, t.resultR ?? null, t.id, user);
      }
    });
    const byId = new Map(updates.map((u) => [u.id, u]));
    return trades.map((t) => byId.get(t.id) ?? t);
  }
  return trades;
}

type NewTrade = Pick<JournalTrade, 'symbol' | 'tf' | 'dir' | 'grade' | 'entry' | 'stop' | 'target' | 'emotion' | 'note' | 'chartImage' | 'snapshot'>;

export async function addTrade(provider: Provider, input: NewTrade, db = getDb(), user: string = OWNER): Promise<JournalTrade> {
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
    ...(input.chartImage ? { chartImage: input.chartImage } : {}),
    ...(input.snapshot ? { snapshot: input.snapshot } : {}),
  };
  db.prepare(
    `INSERT INTO journal_trades (
       id, symbol, tf, dir, grade, entry, stop, target, rr, digits,
       created_at, filled_at, closed_at, status, result_r, emotion, note, chart_image, user_id, snapshot
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?, ?, ?, ?, ?)`,
  ).run(
    trade.id,
    trade.symbol,
    trade.tf,
    trade.dir,
    trade.grade,
    trade.entry,
    trade.stop,
    trade.target,
    trade.rr,
    trade.digits,
    trade.createdAt,
    trade.status,
    trade.emotion,
    trade.note,
    trade.chartImage ?? null,
    user,
    trade.snapshot ? JSON.stringify(trade.snapshot) : null,
  );
  return trade;
}

export async function updateTrade(
  id: string,
  patch: Partial<Pick<JournalTrade, 'note' | 'emotion' | 'status' | 'resultR'>>,
  db = getDb(),
  user: string = OWNER,
): Promise<JournalTrade> {
  const row = db.prepare('SELECT * FROM journal_trades WHERE id = ? AND user_id = ?').get(id, user) as TradeRow | undefined;
  if (!row) throw new Error('Trade not found');
  const current = rowToTrade({ ...row });

  let next: JournalTrade = {
    ...current,
    ...(typeof patch.note === 'string' ? { note: patch.note.slice(0, 2000) } : {}),
    ...(patch.emotion ? { emotion: patch.emotion } : {}),
  };

  // Manual close: the trader ends it early and records the result in R.
  if (patch.status === 'closed' && (current.status === 'pending' || current.status === 'open')) {
    const wasOpen = current.status === 'open';
    next = {
      ...next,
      status: wasOpen ? 'closed' : 'cancelled',
      closedAt: Math.floor(Date.now() / 1000),
      ...(wasOpen ? { resultR: Number.isFinite(patch.resultR) ? Number(patch.resultR) : 0 } : {}),
    };
  }

  db.prepare(
    `UPDATE journal_trades SET note = ?, emotion = ?, status = ?, closed_at = ?, result_r = ? WHERE id = ? AND user_id = ?`,
  ).run(next.note, next.emotion, next.status, next.closedAt ?? null, next.resultR ?? null, id, user);
  return next;
}

export async function deleteTrade(id: string, db = getDb(), user: string = OWNER): Promise<void> {
  const row = db.prepare('SELECT external_id FROM journal_trades WHERE id = ? AND user_id = ?').get(id, user) as
    | { external_id: string | null }
    | undefined;
  if (!row) throw new Error('Trade not found');
  runInTx(db, () => {
    if (row.external_id) {
      db.prepare('INSERT OR IGNORE INTO dismissed_external_trades (external_id, dismissed_at) VALUES (?, ?)').run(
        row.external_id,
        Math.floor(Date.now() / 1000),
      );
    }
    db.prepare('DELETE FROM journal_trades WHERE id = ? AND user_id = ?').run(id, user);
  });
}

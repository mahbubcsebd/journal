import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BacktestResult, Candle, CheckWeights, Dir, Emotion, Grade, JournalTrade, ReactionModel, TF, TradeSnapshot, TradeStatus } from './types.js';
import { OWNER } from './users.js';

export function defaultDataDir(): string {
  return process.env.DATA_DIR ?? path.join(process.cwd(), 'data');
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS journal_trades (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      tf TEXT NOT NULL,
      dir TEXT NOT NULL,
      grade TEXT,
      entry REAL NOT NULL,
      stop REAL NOT NULL,
      target REAL NOT NULL,
      rr REAL NOT NULL,
      digits INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      filled_at INTEGER,
      closed_at INTEGER,
      status TEXT NOT NULL,
      result_r REAL,
      emotion TEXT NOT NULL,
      note TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS candles (
      symbol TEXT NOT NULL,
      tf TEXT NOT NULL,
      time INTEGER NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (symbol, tf, time)
    );

    CREATE INDEX IF NOT EXISTS idx_candles_lookup ON candles(symbol, tf, time);

    CREATE TABLE IF NOT EXISTS backtest_runs (
      cache_key TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      tf TEXT NOT NULL,
      last_candle_time INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      result_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_backtest_runs_time ON backtest_runs(created_at);

    CREATE TABLE IF NOT EXISTS check_calibration (
      symbol TEXT NOT NULL,
      tf TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      weights_json TEXT NOT NULL,
      PRIMARY KEY (symbol, tf)
    );

    CREATE TABLE IF NOT EXISTS dismissed_external_trades (
      external_id TEXT PRIMARY KEY,
      dismissed_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS price_alerts (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      tf TEXT NOT NULL,
      condition TEXT NOT NULL,
      target_price REAL,
      digits INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      triggered_at INTEGER,
      last_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_price_alerts_active ON price_alerts(symbol, tf, active);

    CREATE TABLE IF NOT EXISTS reaction_models (
      symbol TEXT NOT NULL,
      tf TEXT NOT NULL,
      last_candle_time INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      model_json TEXT NOT NULL,
      PRIMARY KEY (symbol, tf)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      subscription_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  const cols = new Set(
    (db.prepare('PRAGMA table_info(journal_trades)').all() as Array<{ name: string }>).map((c) => c.name),
  );
  const extraCols: readonly [string, string][] = [
    ['external_id', 'TEXT'],
    ['pnl_usd', 'REAL'],
    ['source', "TEXT NOT NULL DEFAULT 'paper'"],
    ['volume', 'REAL'],
    ['exit_price', 'REAL'],
    ['chart_image', 'TEXT'],
    ['snapshot', 'TEXT'],
  ];
  for (const [col, def] of extraCols) {
    if (!cols.has(col)) db.exec(`ALTER TABLE journal_trades ADD COLUMN ${col} ${def}`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_external ON journal_trades(external_id) WHERE external_id IS NOT NULL');

  // Per-user rows. Rows from before multi-user support belong to the owner.
  for (const table of USER_TABLES) addUserColumn(db, table);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_journal_user ON journal_trades(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_price_alerts_user ON price_alerts(user_id);
    CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
  `);
}

const USER_TABLES = ['journal_trades', 'price_alerts', 'push_subscriptions'] as const;

function addUserColumn(db: DatabaseSync, table: (typeof USER_TABLES)[number]) {
  const has = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === 'user_id');
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT NOT NULL DEFAULT '${OWNER}'`);
}

export function runInTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Import legacy flat-file journal.json once when SQLite journal_trades is empty. */
export function migrateLegacyJournal(db: DatabaseSync, jsonPath: string) {
  const row = db.prepare('SELECT COUNT(*) AS count FROM journal_trades').get() as { count: number } | undefined;
  if ((row?.count ?? 0) > 0 || !existsSync(jsonPath)) return;
  try {
    const parsed = JSON.parse(readFileSync(jsonPath, 'utf8')) as JournalTrade[];
    if (!Array.isArray(parsed) || parsed.length === 0) return;
    const insert = db.prepare(`
      INSERT OR IGNORE INTO journal_trades (
        id, symbol, tf, dir, grade, entry, stop, target, rr, digits,
        created_at, filled_at, closed_at, status, result_r, emotion, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    runInTx(db, () => {
      for (const t of parsed) {
        insert.run(
          t.id,
          t.symbol,
          t.tf,
          t.dir,
          t.grade ?? null,
          t.entry,
          t.stop,
          t.target,
          t.rr,
          t.digits,
          t.createdAt,
          t.filledAt ?? null,
          t.closedAt ?? null,
          t.status,
          t.resultR ?? null,
          t.emotion,
          t.note ?? '',
        );
      }
    });
    renameSync(jsonPath, `${jsonPath}.migrated`);
  } catch (err) {
    console.warn('[DB] Failed to migrate legacy journal.json:', err);
  }
}

export function openDatabase(dbPath?: string): DatabaseSync {
  const target = dbPath ?? path.join(defaultDataDir(), 'smc-desk.db');
  if (target !== ':memory:') {
    mkdirSync(path.dirname(target), { recursive: true });
  }
  const db = new DatabaseSync(target);
  if (target !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  }
  initSchema(db);
  if (target !== ':memory:') {
    migrateLegacyJournal(db, path.join(path.dirname(target), 'journal.json'));
  }
  return db;
}

let singleton: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!singleton) singleton = openDatabase();
  return singleton;
}

// ---- Candles cache ---------------------------------------------------------
export function saveCandles(symbol: string, tf: TF, list: readonly Candle[], db = getDb()): void {
  if (list.length === 0) return;
  const upsert = db.prepare(`
    INSERT INTO candles (symbol, tf, time, open, high, low, close, volume)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol, tf, time) DO UPDATE SET
      open = excluded.open,
      high = excluded.high,
      low = excluded.low,
      close = excluded.close,
      volume = excluded.volume
  `);
  runInTx(db, () => {
    for (const c of list) {
      upsert.run(symbol, tf, c.time, c.open, c.high, c.low, c.close, c.volume ?? 0);
    }
  });
}

export function loadCandles(symbol: string, tf: TF, limit = 5000, db = getDb()): Candle[] {
  const rows = db
    .prepare(
      `SELECT time, open, high, low, close, volume FROM (
        SELECT time, open, high, low, close, volume
        FROM candles
        WHERE symbol = ? AND tf = ?
        ORDER BY time DESC
        LIMIT ?
      ) ORDER BY time ASC`,
    )
    .all(symbol, tf, limit) as Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  return rows.map((r) => ({
    time: Number(r.time),
    open: Number(r.open),
    high: Number(r.high),
    low: Number(r.low),
    close: Number(r.close),
    volume: Number(r.volume),
  }));
}

/** Merge cached history with fresh candles (fresh overrides any overlapping timestamps), sorted ascending. */
export function mergeCandles(cached: readonly Candle[], fresh: readonly Candle[], limit: number): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const c of cached) byTime.set(c.time, c);
  for (const c of fresh) byTime.set(c.time, c);
  const merged = [...byTime.values()].sort((a, b) => a.time - b.time);
  return merged.length > limit ? merged.slice(-limit) : merged;
}

// ---- Checklist weight calibration cache ------------------------------------
export function loadCheckWeights(symbol: string, tf: TF, db = getDb()): Partial<CheckWeights> | null {
  const row = db
    .prepare('SELECT weights_json FROM check_calibration WHERE symbol = ? AND tf = ?')
    .get(symbol, tf) as { weights_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.weights_json) as CheckWeights;
  } catch {
    return null;
  }
}

export function saveCheckWeights(symbol: string, tf: TF, weights: CheckWeights, db = getDb()): void {
  db.prepare(
    `INSERT INTO check_calibration (symbol, tf, updated_at, weights_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(symbol, tf) DO UPDATE SET
       updated_at = excluded.updated_at,
       weights_json = excluded.weights_json`,
  ).run(symbol, tf, Math.floor(Date.now() / 1000), JSON.stringify(weights));
}

// ---- Backtest runs cache ---------------------------------------------------
export function getBacktestRun(cacheKey: string, db = getDb()): BacktestResult | null {
  const row = db.prepare('SELECT result_json FROM backtest_runs WHERE cache_key = ?').get(cacheKey) as
    | { result_json: string }
    | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as BacktestResult;
  } catch {
    return null;
  }
}

export function saveBacktestRun(cacheKey: string, result: BacktestResult, db = getDb()): void {
  const lastTime = result.to;
  runInTx(db, () => {
    db.prepare(
      `INSERT INTO backtest_runs (cache_key, symbol, tf, last_candle_time, created_at, result_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         created_at = excluded.created_at,
         result_json = excluded.result_json`,
    ).run(cacheKey, result.symbol, result.tf, lastTime, Math.floor(Date.now() / 1000), JSON.stringify(result));
    db.prepare(
      `DELETE FROM backtest_runs WHERE cache_key NOT IN (
         SELECT cache_key FROM backtest_runs ORDER BY created_at DESC LIMIT 200
       )`,
    ).run();
  });
}

// ---- Reaction zone models --------------------------------------------------
export function loadReactionModel(symbol: string, tf: TF, db = getDb()): ReactionModel | null {
  const row = db.prepare('SELECT model_json FROM reaction_models WHERE symbol = ? AND tf = ?').get(symbol, tf) as
    | { model_json: string }
    | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.model_json) as ReactionModel;
  } catch {
    return null;
  }
}

export function saveReactionModel(model: ReactionModel, db = getDb()): void {
  db.prepare(
    `INSERT INTO reaction_models (symbol, tf, last_candle_time, created_at, model_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(symbol, tf) DO UPDATE SET
       last_candle_time = excluded.last_candle_time,
       created_at = excluded.created_at,
       model_json = excluded.model_json`,
  ).run(model.symbol, model.tf, model.to, model.builtAt, JSON.stringify(model));
}

// ---- Journal trade row mapping ---------------------------------------------
export interface TradeRow {
  id: string;
  symbol: string;
  tf: string;
  dir: string;
  grade: string | null;
  entry: number;
  stop: number;
  target: number;
  rr: number;
  digits: number;
  created_at: number;
  filled_at: number | null;
  closed_at: number | null;
  status: string;
  result_r: number | null;
  emotion: string;
  note: string;
  source?: string | null;
  external_id?: string | null;
  pnl_usd?: number | null;
  volume?: number | null;
  exit_price?: number | null;
  chart_image?: string | null;
  snapshot?: string | null;
}

/** A damaged snapshot must not break the journal list. */
function parseSnapshot(json: string | null | undefined): TradeSnapshot | undefined {
  if (!json) return undefined;
  try {
    return JSON.parse(json) as TradeSnapshot;
  } catch (err) {
    console.warn(`Unreadable trade snapshot: ${(err as Error).message}`);
    return undefined;
  }
}

export function rowToTrade(r: TradeRow): JournalTrade {
  const snapshot = parseSnapshot(r.snapshot);
  return {
    ...(snapshot ? { snapshot } : {}),
    id: r.id,
    symbol: r.symbol,
    tf: r.tf as TF,
    dir: r.dir as Dir,
    grade: (r.grade as Grade | null) ?? null,
    entry: Number(r.entry),
    stop: Number(r.stop),
    target: Number(r.target),
    rr: Number(r.rr),
    digits: Number(r.digits),
    createdAt: Number(r.created_at),
    ...(r.filled_at !== null ? { filledAt: Number(r.filled_at) } : {}),
    ...(r.closed_at !== null ? { closedAt: Number(r.closed_at) } : {}),
    status: r.status as TradeStatus,
    ...(r.result_r !== null ? { resultR: Number(r.result_r) } : {}),
    emotion: r.emotion as Emotion,
    note: r.note,
    source: r.source === 'mt5' ? 'mt5' : 'paper',
    ...(r.external_id ? { externalId: r.external_id } : {}),
    ...(r.pnl_usd !== null && r.pnl_usd !== undefined ? { pnlUsd: Number(r.pnl_usd) } : {}),
    ...(r.volume !== null && r.volume !== undefined ? { volume: Number(r.volume) } : {}),
    ...(r.exit_price !== null && r.exit_price !== undefined ? { exitPrice: Number(r.exit_price) } : {}),
    ...(r.chart_image ? { chartImage: r.chart_image } : {}),
  };
}

export function upsertMt5ClosedTrades(trades: readonly JournalTrade[], db = getDb()): number {
  if (trades.length === 0) return 0;
  const dismissed = db.prepare('SELECT 1 FROM dismissed_external_trades WHERE external_id = ?');
  const insert = db.prepare(`
    INSERT INTO journal_trades (
      id, symbol, tf, dir, grade, entry, stop, target, rr, digits,
      created_at, filled_at, closed_at, status, result_r, emotion, note,
      source, external_id, pnl_usd, volume, exit_price
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'mt5', ?, ?, ?, ?)
    ON CONFLICT(external_id) WHERE external_id IS NOT NULL DO NOTHING
  `);
  let inserted = 0;
  runInTx(db, () => {
    for (const t of trades) {
      if (!t.externalId) continue;
      if (dismissed.get(t.externalId)) continue;
      const res = insert.run(
        t.id,
        t.symbol,
        t.tf,
        t.dir,
        t.grade,
        t.entry,
        t.stop,
        t.target,
        t.rr,
        t.digits,
        t.createdAt,
        t.filledAt ?? null,
        t.closedAt ?? null,
        t.status,
        t.emotion,
        t.note,
        t.externalId,
        t.pnlUsd ?? null,
        t.volume ?? null,
        t.exitPrice ?? null,
      );
      inserted += Number(res.changes);
    }
  });
  return inserted;
}

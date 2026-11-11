import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CHECK_WEIGHTS } from './analysis/calibration.js';
import {
  getBacktestRun,
  loadCandles,
  loadCheckWeights,
  mergeCandles,
  migrateLegacyJournal,
  openDatabase,
  saveBacktestRun,
  saveCandles,
  saveCheckWeights,
} from './db.js';
import type { BacktestResult, BacktestStats, Candle, JournalTrade } from './types.js';

function makeCandles(times: number[], base = 2600): Candle[] {
  return times.map((time, i) => ({
    time,
    open: base + i,
    high: base + i + 2,
    low: base + i - 1,
    close: base + i + 0.5,
  }));
}

function emptyStats(): BacktestStats {
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    totalR: 0,
    avgR: 0,
    expectancy: 0,
    avgWinR: 0,
    avgLossR: 0,
    profitFactor: null,
    maxDrawdownR: 0,
    cancelled: 0,
  };
}

test('saveCandles and loadCandles persist sorted unique bars and obey limit', () => {
  const db = openDatabase(':memory:');
  try {
    saveCandles('XAUUSD', 'M15', makeCandles([300, 100, 200], 2600), db);
    saveCandles('XAUUSD', 'M15', [{ time: 200, open: 2700, high: 2710, low: 2690, close: 2705 }], db);
    saveCandles('XAUUSD', 'M15', makeCandles([400], 2600), db);

    const all = loadCandles('XAUUSD', 'M15', 10, db);
    assert.deepEqual(
      all.map((c) => c.time),
      [100, 200, 300, 400],
    );
    assert.equal(all[1]?.close, 2705);

    const lastTwo = loadCandles('XAUUSD', 'M15', 2, db);
    assert.deepEqual(
      lastTwo.map((c) => c.time),
      [300, 400],
    );
  } finally {
    db.close();
  }
});

test('mergeCandles prefers fresh bars, preserves order and leaves inputs untouched', () => {
  const cached = makeCandles([100, 200, 300], 2500);
  const fresh = [{ time: 300, open: 2900, high: 2910, low: 2890, close: 2905 }, ...makeCandles([400], 2900)];
  const merged = mergeCandles(cached, fresh, 3);

  assert.equal(cached[2]?.close, 2502.5);
  assert.deepEqual(
    merged.map((c) => c.time),
    [200, 300, 400],
  );
  assert.equal(merged[1]?.close, 2905);
});

test('saveBacktestRun and getBacktestRun round-trip JSON snapshots', () => {
  const db = openDatabase(':memory:');
  try {
    assert.equal(getBacktestRun('missing', db), null);
    const sample: BacktestResult = {
      symbol: 'XAUUSD',
      tf: 'M15',
      digits: 2,
      candles: 500,
      from: 100,
      to: 900,
      stats: emptyStats(),
      byGrade: { A: emptyStats(), B: emptyStats(), C: emptyStats() },
      byCalibratedGrade: { A: emptyStats(), B: emptyStats(), C: emptyStats() },
      bySession: { asia: emptyStats(), london: emptyStats(), newyork: emptyStats(), off: emptyStats() },
      byWeekday: {
        mon: emptyStats(),
        tue: emptyStats(),
        wed: emptyStats(),
        thu: emptyStats(),
        fri: emptyStats(),
        sat: emptyStats(),
        sun: emptyStats(),
      },
      byCheck: {
        structure: { passed: emptyStats(), failed: emptyStats() },
        htf: { passed: emptyStats(), failed: emptyStats() },
        location: { passed: emptyStats(), failed: emptyStats() },
        displacement: { passed: emptyStats(), failed: emptyStats() },
        fvg: { passed: emptyStats(), failed: emptyStats() },
        sweep: { passed: emptyStats(), failed: emptyStats() },
        fresh: { passed: emptyStats(), failed: emptyStats() },
        killzone: { passed: emptyStats(), failed: emptyStats() },
        judas: { passed: emptyStats(), failed: emptyStats() },
      },
      calibration: [],
      weights: DEFAULT_CHECK_WEIGHTS,
      trades: [],
    };
    saveBacktestRun('XAUUSD:M15:900', sample, db);
    const loaded = getBacktestRun('XAUUSD:M15:900', db);
    assert.deepEqual(loaded, sample);

    assert.equal(loadCheckWeights('XAUUSD', 'M15', db), null);
    const tuned = { ...DEFAULT_CHECK_WEIGHTS, sweep: 1.75 };
    saveCheckWeights('XAUUSD', 'M15', tuned, db);
    assert.deepEqual(loadCheckWeights('XAUUSD', 'M15', db), tuned);
  } finally {
    db.close();
  }
});

test('migrateLegacyJournal imports legacy JSON once and renames the file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-desk-migrate-'));
  const dbPath = path.join(dir, 'desk.sqlite');
  const jsonPath = path.join(dir, 'journal.json');
  const legacy: JournalTrade[] = [
    {
      id: 't-1',
      symbol: 'XAUUSD',
      tf: 'M15',
      dir: 'bull',
      grade: 'A',
      entry: 2650,
      stop: 2640,
      target: 2670,
      rr: 2,
      digits: 2,
      createdAt: 1_700_000_000,
      status: 'pending',
      emotion: 'calm',
      note: 'imported setup',
    },
  ];
  fs.writeFileSync(jsonPath, JSON.stringify(legacy), 'utf8');

  const db = openDatabase(dbPath);
  try {
    migrateLegacyJournal(db, jsonPath);
    const rows = db.prepare('SELECT id, note FROM journal_trades').all() as Array<{ id: string; note: string }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.id, 't-1');
    assert.equal(rows[0]?.note, 'imported setup');
    assert.equal(fs.existsSync(jsonPath), false);
    assert.equal(fs.existsSync(`${jsonPath}.migrated`), true);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

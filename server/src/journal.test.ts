import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase } from './db.js';
import { addTrade, deleteTrade, listTrades, settle, updateTrade } from './journal.js';
import type { Provider } from './providers/index.js';
import type { Candle, JournalTrade } from './types.js';

function makeTrade(overrides: Partial<JournalTrade> = {}): JournalTrade {
  return {
    id: 'trade-1',
    symbol: 'XAUUSD',
    tf: 'M15',
    dir: 'bull',
    grade: 'A',
    entry: 2650,
    stop: 2645,
    target: 2660,
    rr: 2,
    digits: 2,
    createdAt: 1000,
    status: 'pending',
    emotion: 'calm',
    note: '',
    ...overrides,
  };
}

function mockProvider(m1: Candle[]): Provider {
  return {
    name: 'mock',
    symbols: ['XAUUSD'],
    async getDigits() {
      return 2;
    },
    async getSymbolInfo(symbol) {
      return {
        symbol,
        digits: 2,
        tradeTickValue: 1,
        tradeTickSize: 0.01,
        tradeContractSize: 100,
        volumeMin: 0.01,
        volumeMax: 100,
        volumeStep: 0.01,
        currencyProfit: 'USD',
      };
    },
    async getAccountSnapshot() {
      return { account: null, positions: [], deals: [], updatedAt: 0 };
    },
    async getCandles() {
      return m1;
    },
    subscribe() {
      return () => {};
    },
  };
}

test('settle handles pending fill then target win without mutating input', () => {
  const input = makeTrade();
  const m1: Candle[] = [
    { time: 940, open: 2655, high: 2656, low: 2640, close: 2655 },
    { time: 1060, open: 2652, high: 2653, low: 2649.5, close: 2651 },
    { time: 1120, open: 2651, high: 2661, low: 2650, close: 2660 },
  ];
  const { trade, changed } = settle(input, m1);

  assert.equal(input.status, 'pending');
  assert.equal(changed, true);
  assert.equal(trade.status, 'won');
  assert.equal(trade.filledAt, 1060);
  assert.equal(trade.closedAt, 1120);
  assert.equal(trade.resultR, 2);
});

test('settle marks same-minute fill and stop hit as lost', () => {
  const input = makeTrade({ dir: 'bear', entry: 2650, stop: 2655, target: 2640 });
  const m1: Candle[] = [{ time: 1060, open: 2648, high: 2656, low: 2647, close: 2655 }];
  const { trade, changed } = settle(input, m1);

  assert.equal(changed, true);
  assert.equal(trade.status, 'lost');
  assert.equal(trade.filledAt, 1060);
  assert.equal(trade.closedAt, 1060);
  assert.equal(trade.resultR, -1);
});

test('settle cancels pending setup if target reaches before entry or after 48h expiry', () => {
  const tpBeforeEntry = settle(makeTrade(), [{ time: 1060, open: 2652, high: 2661, low: 2651, close: 2659 }]);
  assert.equal(tpBeforeEntry.trade.status, 'cancelled');
  assert.equal(tpBeforeEntry.trade.closedAt, 1060);

  const expired = settle(makeTrade(), [{ time: 1000 + 48 * 3600 + 60, open: 2653, high: 2654, low: 2652, close: 2653 }]);
  assert.equal(expired.trade.status, 'cancelled');
});

test('journal CRUD persists, settles, updates and deletes trades in SQLite', async () => {
  const db = openDatabase(':memory:');
  const bars: Candle[] = [{ time: 1000, open: 2652, high: 2653, low: 2651, close: 2652 }];
  const provider = mockProvider(bars);

  try {
    await assert.rejects(
      () =>
        addTrade(
          provider,
          { symbol: 'XAUUSD', tf: 'M15', dir: 'bull', grade: 'B', entry: 2650, stop: 2655, target: 2660, emotion: 'calm', note: '' },
          db,
        ),
      /stop < entry < target/,
    );

    const added = await addTrade(
      provider,
      { symbol: 'XAUUSD', tf: 'M15', dir: 'bull', grade: 'A', entry: 2650, stop: 2645, target: 2660, emotion: 'confident', note: 'sweep' },
      db,
    );
    assert.equal(added.status, 'pending');
    assert.equal(added.rr, 2);

    bars.push(
      { time: 1060, open: 2651, high: 2652, low: 2649, close: 2650 },
      { time: 1120, open: 2650, high: 2662, low: 2649, close: 2661 },
    );

    const listed = await listTrades(provider, db);
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.status, 'won');
    assert.equal(listed[0]?.resultR, 2);

    const edited = await updateTrade(added.id, { note: 'clean execution', emotion: 'calm' }, db);
    assert.equal(edited.note, 'clean execution');
    assert.equal(edited.emotion, 'calm');

    await deleteTrade(added.id, db);
    const afterDelete = await listTrades(provider, db);
    assert.equal(afterDelete.length, 0);

    await assert.rejects(() => deleteTrade('missing-id', db), /Trade not found/);
  } finally {
    db.close();
  }
});

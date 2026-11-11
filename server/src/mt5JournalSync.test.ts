import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase, upsertMt5ClosedTrades } from './db.js';
import { deleteTrade, listTrades, updateTrade } from './journal.js';
import { normalizeSymbol, reconcileClosedPositions } from './mt5JournalSync.js';
import type { Provider } from './providers/index.js';
import type { AccountSnapshot, Mt5Deal, OpenPosition } from './types.js';

function deal(overrides: Partial<Mt5Deal> = {}): Mt5Deal {
  return {
    ticket: 1,
    positionId: 100,
    symbol: 'XAUUSDm',
    side: 'buy',
    entry: 0,
    volume: 0.1,
    price: 2650,
    profit: 0,
    commission: -0.35,
    swap: 0,
    time: 1700000000,
    digits: 3,
    comment: '',
    ...overrides,
  };
}

function mt5ProviderWith(snapshot: AccountSnapshot): Provider {
  return {
    name: 'mt5',
    symbols: ['XAUUSD', 'EURUSD'],
    async getDigits() {
      return 3;
    },
    async getSymbolInfo(symbol) {
      return {
        symbol,
        digits: 3,
        tradeTickValue: 0.1,
        tradeTickSize: 0.001,
        tradeContractSize: 100,
        volumeMin: 0.01,
        volumeMax: 100,
        volumeStep: 0.01,
        currencyProfit: 'USD',
      };
    },
    async getAccountSnapshot() {
      return snapshot;
    },
    async getCandles() {
      return [{ time: 1700005000, open: 2650, high: 2660, low: 2645, close: 2655 }];
    },
    subscribe() {
      return () => {};
    },
  };
}

test('normalizeSymbol maps broker-suffixed pairs to configured symbols', () => {
  assert.equal(normalizeSymbol('XAUUSDm', ['XAUUSD', 'EURUSD']), 'XAUUSD');
  assert.equal(normalizeSymbol('eurusd.pro', ['XAUUSD', 'EURUSD']), 'EURUSD');
  assert.equal(normalizeSymbol('USDJPY', ['XAUUSD', 'EURUSD']), 'USDJPY');
});

test('reconcileClosedPositions aggregates partial closes, commissions and swaps cleanly', () => {
  const deals: Mt5Deal[] = [
    deal({ ticket: 10, positionId: 501, side: 'buy', entry: 0, volume: 0.2, price: 2650, commission: -0.7, time: 1000 }),
    deal({ ticket: 11, positionId: 501, side: 'sell', entry: 1, volume: 0.1, price: 2655, profit: 50, commission: -0.35, time: 1300 }),
    deal({
      ticket: 12,
      positionId: 501,
      side: 'sell',
      entry: 1,
      volume: 0.1,
      price: 2665,
      profit: 150,
      commission: -0.35,
      swap: -1.6,
      time: 1600,
    }),
    // Losing sell trade
    deal({ ticket: 20, positionId: 502, symbol: 'EURUSDm', digits: 5, side: 'sell', entry: 0, volume: 0.1, price: 1.08, commission: -0.2, time: 2000 }),
    deal({ ticket: 21, positionId: 502, symbol: 'EURUSDm', digits: 5, side: 'buy', entry: 1, volume: 0.1, price: 1.0825, profit: -25, commission: -0.2, time: 2500 }),
  ];

  const trades = reconcileClosedPositions(deals, [], ['XAUUSD', 'EURUSD']);
  assert.equal(trades.length, 2);

  const [sellLoss, buyWin] = trades;
  assert.equal(sellLoss.externalId, 'mt5:502');
  assert.equal(sellLoss.symbol, 'EURUSD');
  assert.equal(sellLoss.dir, 'bear');
  assert.equal(sellLoss.status, 'lost');
  assert.equal(sellLoss.pnlUsd, -25.4);
  assert.equal(sellLoss.exitPrice, 1.0825);

  assert.equal(buyWin.externalId, 'mt5:501');
  assert.equal(buyWin.symbol, 'XAUUSD');
  assert.equal(buyWin.dir, 'bull');
  assert.equal(buyWin.status, 'won');
  assert.equal(buyWin.volume, 0.2);
  assert.equal(buyWin.entry, 2650);
  assert.equal(buyWin.exitPrice, 2660);
  assert.equal(buyWin.pnlUsd, 197);
  assert.equal(buyWin.filledAt, 1000);
  assert.equal(buyWin.closedAt, 1600);
});

test('reconcileClosedPositions skips still-open or partial positions', () => {
  const openPos: OpenPosition = {
    ticket: 601,
    symbol: 'XAUUSDm',
    dir: 'bull',
    volume: 0.05,
    priceOpen: 2650,
    priceCurrent: 2654,
    sl: 2645,
    tp: 2660,
    profit: 20,
    swap: 0,
    time: 1000,
    digits: 3,
    comment: '',
  };
  const deals: Mt5Deal[] = [
    deal({ ticket: 30, positionId: 601, entry: 0, volume: 0.1, price: 2650, time: 1000 }),
    deal({ ticket: 31, positionId: 601, entry: 1, volume: 0.05, price: 2655, profit: 25, time: 1200 }),
    // Position 602 had partial exit only without matching openPositions record -> outVol < inVol still skips
    deal({ ticket: 40, positionId: 602, entry: 0, volume: 0.2, price: 2650, time: 1000 }),
    deal({ ticket: 41, positionId: 602, entry: 1, volume: 0.05, price: 2654, profit: 20, time: 1200 }),
  ];

  const trades = reconcileClosedPositions(deals, [openPos], ['XAUUSD']);
  assert.equal(trades.length, 0);
});

test('MT5 journal sync is idempotent, keeps manual annotations, and stays deleted', async () => {
  const db = openDatabase(':memory:');
  try {
    const snapshot: AccountSnapshot = {
      account: null,
      positions: [],
      deals: [
        deal({ ticket: 50, positionId: 701, side: 'buy', entry: 0, volume: 0.1, price: 2650, commission: 0, time: 3000 }),
        deal({ ticket: 51, positionId: 701, side: 'sell', entry: 1, volume: 0.1, price: 2658, profit: 80, commission: 0, time: 3600 }),
      ],
      updatedAt: 4000,
    };
    const provider = mt5ProviderWith(snapshot);

    const firstList = await listTrades(provider, db);
    assert.equal(firstList.length, 1);
    assert.equal(firstList[0].source, 'mt5');
    assert.equal(firstList[0].pnlUsd, 80);

    // Annotate the synced MT5 trade and re-run listTrades: annotations survive and no duplicate is inserted.
    await updateTrade(firstList[0].id, { emotion: 'confident', note: 'Clean NY killzone sweep' }, db);
    const secondList = await listTrades(provider, db);
    assert.equal(secondList.length, 1);
    assert.equal(secondList[0].emotion, 'confident');
    assert.equal(secondList[0].note, 'Clean NY killzone sweep');

    // Deleting an MT5 trade suppresses future auto re-imports for that externalId.
    await deleteTrade(firstList[0].id, db);
    assert.equal(upsertMt5ClosedTrades(reconcileClosedPositions(snapshot.deals, [], ['XAUUSD']), db), 0);
    const afterDelete = await listTrades(provider, db);
    assert.equal(afterDelete.length, 0);
  } finally {
    db.close();
  }
});


import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateRiskGuard, utcDayStartSec } from './riskGuard.js';
import type { AccountSnapshot, JournalTrade } from './types.js';

const DAY_START = 1_794_355_200; // 2026-11-11 00:00:00 UTC

function makeTrade(overrides: Partial<JournalTrade>): JournalTrade {
  return {
    id: overrides.id ?? 't1',
    createdAt: DAY_START + 3600,
    symbol: 'XAUUSD',
    tf: 'M15',
    dir: 'bull',
    grade: 'A',
    entry: 2650,
    stop: 2645,
    target: 2660,
    rr: 2,
    digits: 2,
    emotion: 'calm',
    note: '',
    status: 'lost',
    resultR: -1,
    closedAt: DAY_START + 5400,
    ...overrides,
  };
}

test('evaluateRiskGuard counts today non-cancelled trades and triggers maxTrades without mutating inputs', () => {
  const trades: JournalTrade[] = [
    makeTrade({ id: 'yesterday', createdAt: DAY_START - 600, closedAt: DAY_START - 300, status: 'lost', resultR: -1 }),
    makeTrade({ id: 'cancelled', createdAt: DAY_START + 100, status: 'cancelled', resultR: 0 }),
    makeTrade({ id: 'open-paper', createdAt: DAY_START + 200, status: 'pending', resultR: undefined, closedAt: undefined }),
    makeTrade({ id: 't2', createdAt: DAY_START + 300, status: 'won', resultR: 1.5, closedAt: DAY_START + 900 }),
    makeTrade({ id: 't3', createdAt: DAY_START + 400, status: 'lost', resultR: -1, closedAt: DAY_START + 1000 }),
  ];
  const snapshotBefore = JSON.stringify(trades);

  const status = evaluateRiskGuard({
    trades,
    dayStartSec: DAY_START,
    maxTrades: 3,
    maxLossR: 2,
    balance: 1000,
    riskPct: 1,
  });

  assert.equal(JSON.stringify(trades), snapshotBefore);
  assert.equal(status.tradesToday, 3);
  assert.equal(status.netR, 0.5);
  assert.equal(status.lostR, 0);
  assert.equal(status.tradesLimitHit, true);
  assert.equal(status.lossLimitHit, false);
  assert.equal(status.anyLimitHit, true);
});

test('evaluateRiskGuard converts MT5 pnlUsd to R and includes negative floating drawdown', () => {
  const trades: JournalTrade[] = [
    // Synced MT5 trade without resultR: -15 USD on $10 1R risk = -1.5R
    makeTrade({
      id: 'mt5-1',
      source: 'mt5',
      resultR: undefined,
      pnlUsd: -15,
      status: 'closed',
      closedAt: DAY_START + 7200,
    }),
  ];
  const account: AccountSnapshot = {
    account: {
      login: 1,
      server: 'Exness',
      currency: 'USD',
      leverage: 200,
      balance: 1000,
      equity: 993,
      margin: 10,
      marginFree: 983,
      profit: -7,
    },
    positions: [
      {
        ticket: 101,
        symbol: 'XAUUSD',
        dir: 'bull',
        volume: 0.02,
        priceOpen: 2650,
        priceCurrent: 2646.5,
        sl: 2640,
        tp: null,
        profit: -6.5,
        swap: -0.5,
        time: DAY_START + 7500,
        digits: 3,
        comment: '',
      },
    ],
    deals: [],
    updatedAt: DAY_START + 7500,
  };

  const status = evaluateRiskGuard({
    trades,
    dayStartSec: DAY_START,
    maxTrades: 5,
    maxLossR: 2,
    balance: 0, // falls back to MT5 account balance ($1,000 * 1% = $10/R)
    riskPct: 1,
    account,
  });

  assert.equal(status.riskMoneyUsd, 10);
  assert.equal(status.lostR, 1.5);
  assert.equal(status.floatingUsd, -7);
  assert.equal(status.effectiveLostR, 2.2);
  assert.equal(status.lossLimitHit, true);
  assert.equal(status.tradesLimitHit, false);
  assert.equal(status.anyLimitHit, true);
});

test('utcDayStartSec aligns timestamps to UTC midnight', () => {
  assert.equal(utcDayStartSec(DAY_START + 12345), DAY_START);
});

test('cooldown starts after the set number of losses in a row and ends on time', () => {
  const closed = (id: string, closedAt: number, resultR: number) =>
    ({ id, status: resultR < 0 ? 'lost' : 'won', createdAt: closedAt - 600, closedAt, resultR }) as JournalTrade;
  const trades = [closed('a', 1000, 1), closed('b', 2000, -1), closed('c', 3000, -1)];
  const base = { trades, dayStartSec: 0, maxTrades: 0, maxLossR: 0, balance: 1000, riskPct: 1, cooldownLosses: 2, cooldownMin: 60 };
  const during = evaluateRiskGuard({ ...base, nowSec: 3000 + 30 * 60 });
  assert.equal(during.lossStreak, 2);
  assert.equal(during.cooldownUntil, 3000 + 3600);
  assert.equal(during.anyLimitHit, true);
  assert.equal(evaluateRiskGuard({ ...base, nowSec: 3000 + 3601 }).cooldownHit, false);
  assert.equal(evaluateRiskGuard({ ...base, cooldownLosses: 3, nowSec: 3100 }).cooldownHit, false);
});

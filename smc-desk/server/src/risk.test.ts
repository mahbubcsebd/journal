import assert from 'node:assert/strict';
import test from 'node:test';
import { calculatePositionSize } from './risk.js';
import type { SymbolInfo } from './types.js';

const XAU_INFO: SymbolInfo = {
  symbol: 'XAUUSD',
  digits: 2,
  tradeTickValue: 1,
  tradeTickSize: 0.01,
  tradeContractSize: 100,
  volumeMin: 0.01,
  volumeMax: 200,
  volumeStep: 0.01,
  currencyProfit: 'USD',
};

const EURGBP_INFO: SymbolInfo = {
  symbol: 'EURGBP',
  digits: 5,
  tradeTickValue: 1.27,
  tradeTickSize: 0.00001,
  tradeContractSize: 100000,
  volumeMin: 0.01,
  volumeMax: 100,
  volumeStep: 0.01,
  currencyProfit: 'GBP',
};

test('calculatePositionSize uses MT5 tick value, tick size and volume step cleanly', () => {
  // Balance $10,000, risk 1% ($100), XAUUSD entry 2650 -> stop 2645 ($5 = 500 ticks, $500/lot) => 0.20 lots
  const res = calculatePositionSize('XAUUSD', 2650, 2645, 10_000, 1, XAU_INFO);
  assert.equal(res.lots, 0.2);
  assert.equal(res.loss, 100);
  assert.equal(res.exact, true);
  assert.equal(res.riskMoney, 100);
});

test('calculatePositionSize handles non-USD quote crosses accurately via broker tick value', () => {
  // EURGBP: SL = 0.0020 (200 ticks * $1.27 = $254/lot), risk $100 -> 0.3937 -> floors to 0.39 lots
  const res = calculatePositionSize('EURGBP', 0.852, 0.85, 10_000, 1, EURGBP_INFO);
  assert.equal(res.lots, 0.39);
  assert.equal(res.exact, true);
  assert.equal(res.loss, 99.06);
});

test('calculatePositionSize enforces volumeMin, volumeMax and custom volumeStep', () => {
  const miniStep: SymbolInfo = { ...XAU_INFO, volumeMin: 0.1, volumeStep: 0.05, volumeMax: 2 };
  // Risk $10 on $5 stop -> 0.02 lots < volumeMin 0.10 -> returns 0 lots
  const tooSmall = calculatePositionSize('XAUUSD', 2650, 2645, 1000, 1, miniStep);
  assert.equal(tooSmall.lots, 0);

  // Risk $1000 on $5 stop -> 2.00 lots capped at volumeMax 2
  const capped = calculatePositionSize('XAUUSD', 2650, 2645, 50_000, 5, miniStep);
  assert.equal(capped.lots, 2);

  // Zero SL distance returns 0 cleanly
  const bad = calculatePositionSize('XAUUSD', 2650, 2650, 10_000, 1, XAU_INFO);
  assert.equal(bad.lots, 0);
});


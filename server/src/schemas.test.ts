import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bridgeAccountResponseSchema,
  bridgeCandlesResponseSchema,
  bridgeSymbolInfoResponseSchema,
  formatZodError,
  makeServerSchemas,
  rawNewsFeedSchema,
} from './schemas.js';

const schemas = makeServerSchemas(['XAUUSD', 'EURUSD']);

test('query schemas accept valid defaults and reject invalid values', () => {
  const okAnalysis = schemas.analysisQuery.safeParse({ symbol: 'XAUUSD', tf: 'M15', until: '1794387300' });
  assert.equal(okAnalysis.success, true);
  if (okAnalysis.success) assert.equal(okAnalysis.data.until, 1794387300);

  assert.equal(schemas.analysisQuery.safeParse({ symbol: 'BTCUSD' }).success, false);
  assert.equal(schemas.analysisQuery.safeParse({ until: 'not-a-number' }).success, false);
  assert.equal(schemas.analysisQuery.safeParse({ extra: '1' }).success, false);

  const okScan = schemas.scanQuery.safeParse({ tfs: 'M15, H1' });
  assert.equal(okScan.success, true);
  if (okScan.success) assert.deepEqual(okScan.data.tfs, ['M15', 'H1']);
  assert.equal(schemas.scanQuery.safeParse({ tfs: 'M15,W1' }).success, false);

  const okBt = schemas.backtestQuery.safeParse({
    symbol: 'XAUUSD',
    tf: 'M15',
    spread: '0.35',
    commissionR: '0.05',
    partialTp: 'true',
    breakEven: '1',
  });
  assert.equal(okBt.success, true);
  if (okBt.success) {
    assert.equal(okBt.data.spread, 0.35);
    assert.equal(okBt.data.commissionR, 0.05);
    assert.equal(okBt.data.partialTp, true);
    assert.equal(okBt.data.breakEven, true);
  }
  assert.equal(schemas.backtestQuery.safeParse({ spread: '-1' }).success, false);
  assert.equal(schemas.backtestQuery.safeParse({ commissionR: '3' }).success, false);
  assert.equal(schemas.backtestQuery.safeParse({ partialTp: 'maybe' }).success, false);
});

test('journal POST and PATCH schemas enforce trade geometry and reject unknown keys', () => {
  const validBuy = schemas.createTradeBody.safeParse({
    symbol: 'XAUUSD',
    tf: 'M15',
    dir: 'bull',
    grade: 'A',
    entry: 4050,
    stop: 4040,
    target: 4070,
    emotion: 'calm',
    note: 'clean OB',
  });
  assert.equal(validBuy.success, true);

  const invalidBuy = schemas.createTradeBody.safeParse({
    symbol: 'XAUUSD',
    tf: 'M15',
    dir: 'bull',
    entry: 4050,
    stop: 4060,
    target: 4070,
  });
  assert.equal(invalidBuy.success, false);

  const extraKey = schemas.createTradeBody.safeParse({
    symbol: 'XAUUSD',
    tf: 'M15',
    dir: 'bear',
    entry: 4050,
    stop: 4060,
    target: 4030,
    injected: true,
  });
  assert.equal(extraKey.success, false);

  assert.equal(schemas.patchTradeBody.safeParse({ status: 'closed', resultR: 1.5 }).success, true);
  assert.equal(schemas.patchTradeBody.safeParse({}).success, false);
  assert.equal(schemas.patchTradeBody.safeParse({ status: 'won' }).success, false);
  assert.equal(
    schemas.createTradeBody.safeParse({
      symbol: 'XAUUSD',
      tf: 'M15',
      dir: 'bull',
      entry: 4050,
      stop: 4040,
      target: 4070,
      chartImage: 'data:image/webp;base64,QUJD',
    }).success,
    true,
  );
  assert.equal(
    schemas.createTradeBody.safeParse({
      symbol: 'XAUUSD',
      tf: 'M15',
      dir: 'bull',
      entry: 4050,
      stop: 4040,
      target: 4070,
      chartImage: 'https://evil.example/img.png',
    }).success,
    false,
  );
});

test('wsSubscribe validates subscribe payloads strictly', () => {
  assert.equal(schemas.wsSubscribe.safeParse({ type: 'subscribe', symbol: 'XAUUSD', tf: 'M5' }).success, true);
  assert.equal(schemas.wsSubscribe.safeParse({ type: 'subscribe', symbol: 'UNKNOWN', tf: 'M5' }).success, false);
  assert.equal(schemas.wsSubscribe.safeParse({ type: 'ping' }).success, false);
});

test('bridgeCandlesResponseSchema validates bridge candles and error responses', () => {
  const ok = bridgeCandlesResponseSchema.safeParse({
    symbol: 'XAUUSD',
    digits: 2,
    candles: [[1794387300, 4050.1, 4052.0, 4049.5, 4051.2, 120]],
  });
  assert.equal(ok.success, true);

  const err = bridgeCandlesResponseSchema.safeParse({ error: 'IPC send failed' });
  assert.equal(err.success, true);

  const badTuple = bridgeCandlesResponseSchema.safeParse({
    symbol: 'XAUUSD',
    digits: 2,
    candles: [[1794387300, '4050.1', 4052, 4049, 4051, 10]],
  });
  assert.equal(badTuple.success, false);
  if (!badTuple.success) assert.ok(formatZodError(badTuple.error).length > 0);
});

test('rawNewsFeedSchema parses valid ForexFactory records and rejects invalid ones', () => {
  assert.equal(
    rawNewsFeedSchema.safeParse([{ title: 'CPI m/m', country: 'USD', date: '2026-11-10T08:30:00-05:00', impact: 'High' }]).success,
    true,
  );
  assert.equal(rawNewsFeedSchema.safeParse([{ title: 123 }]).success, false);
});

test('bridgeSymbolInfoResponseSchema and positionSizeQuery validate broker specs and sizing requests', () => {
  const okInfo = bridgeSymbolInfoResponseSchema.safeParse({
    symbol: 'XAUUSD',
    digits: 2,
    tradeTickValue: 1,
    tradeTickSize: 0.01,
    tradeContractSize: 100,
    volumeMin: 0.01,
    volumeMax: 200,
    volumeStep: 0.01,
    currencyProfit: 'USD',
  });
  assert.equal(okInfo.success, true);
  assert.equal(bridgeSymbolInfoResponseSchema.safeParse({ symbol: 'XAUUSD', tradeTickSize: -1 }).success, false);

  const okPos = schemas.positionSizeQuery.safeParse({
    symbol: 'XAUUSD',
    entry: '2650',
    stop: '2645',
    balance: '10000',
    riskPct: '1',
  });
  assert.equal(okPos.success, true);
  assert.equal(schemas.positionSizeQuery.safeParse({ symbol: 'XAUUSD', entry: '2650', stop: '2645', balance: '0', riskPct: '1' }).success, false);
});

test('bridgeAccountResponseSchema validates MT5 account snapshot and errors', () => {
  const ok = bridgeAccountResponseSchema.safeParse({
    account: {
      login: 416541222,
      server: 'Exness-MT5Trial14',
      currency: 'USD',
      leverage: 2000,
      balance: 500,
      equity: 512.5,
      margin: 25,
      marginFree: 487.5,
      profit: 12.5,
    },
    positions: [
      {
        ticket: 1001,
        symbol: 'XAUUSDm',
        dir: 'bull',
        volume: 0.02,
        priceOpen: 2650.5,
        priceCurrent: 2656.75,
        sl: 2645,
        tp: null,
        profit: 12.5,
        swap: 0,
        time: 1794387300,
        digits: 3,
        comment: '',
      },
    ],
    deals: [
      {
        ticket: 2001,
        positionId: 999,
        symbol: 'XAUUSDm',
        side: 'buy',
        entry: 0,
        volume: 0.05,
        price: 2640,
        profit: 0,
        commission: -0.35,
        swap: 0,
        time: 1794380000,
        digits: 3,
        comment: '',
      },
    ],
  });
  assert.equal(ok.success, true);
  assert.equal(bridgeAccountResponseSchema.safeParse({ error: 'Not initialized' }).success, true);
  assert.equal(bridgeAccountResponseSchema.safeParse({ account: { balance: '500' } }).success, false);
  assert.equal(schemas.accountQuery.safeParse({ days: '14' }).success, true);
  assert.equal(schemas.accountQuery.safeParse({ days: '120' }).success, false);
});

test('alert and push schemas enforce price requirements and subscription keys', () => {
  assert.equal(schemas.createAlertBody.safeParse({ symbol: 'XAUUSD', tf: 'M15', condition: 'zone_ob' }).success, true);
  assert.equal(schemas.createAlertBody.safeParse({ symbol: 'XAUUSD', tf: 'M15', condition: 'above', targetPrice: 2700 }).success, true);
  assert.equal(schemas.createAlertBody.safeParse({ symbol: 'XAUUSD', tf: 'M15', condition: 'above' }).success, false);
  assert.equal(schemas.patchAlertBody.safeParse({ active: true }).success, true);
  assert.equal(schemas.patchAlertBody.safeParse({}).success, false);
  assert.equal(
    schemas.pushSubscribeBody.safeParse({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'BOr7fakeKey12345', auth: 'auth12345' },
    }).success,
    true,
  );
  assert.equal(schemas.pushSubscribeBody.safeParse({ endpoint: 'not-a-url', keys: { p256dh: 'short', auth: 'x' } }).success, false);
});

test('riskGuardQuery validates limits and rejects out-of-range settings', () => {
  const ok = schemas.riskGuardQuery.safeParse({ dayStartSec: '1700000000', maxTrades: '3', maxLossR: '2.5', balance: '500', riskPct: '1' });
  assert.equal(ok.success, true);
  assert.equal(schemas.riskGuardQuery.safeParse({}).success, true);
  assert.equal(schemas.riskGuardQuery.safeParse({ maxLossR: '99' }).success, false);
  assert.equal(schemas.riskGuardQuery.safeParse({ maxTrades: '-1' }).success, false);
});

import { strengthQuerySchema } from './schemas.js';

test('strengthQuerySchema enforces valid timeframes and lookback bounds', () => {
  assert.deepEqual(strengthQuerySchema.safeParse({ tf: 'H4', lookback: '14' }).data, { tf: 'H4', lookback: 14 });
  assert.deepEqual(strengthQuerySchema.safeParse({}).data, { tf: 'H1', lookback: 24 });
  assert.equal(strengthQuerySchema.safeParse({ lookback: '999' }).success, false);
});

test('explainBody enforces symbol, timeframe, EN/BN language and optional replay timestamp', () => {
  assert.deepEqual(schemas.explainBody.safeParse({ symbol: 'XAUUSD', tf: 'M15', lang: 'bn' }).data, {
    symbol: 'XAUUSD',
    tf: 'M15',
    lang: 'bn',
  });
  assert.deepEqual(schemas.explainBody.safeParse({ symbol: 'XAUUSD', tf: 'H1', until: '1794387300' }).data, {
    symbol: 'XAUUSD',
    tf: 'H1',
    lang: 'en',
    until: 1794387300,
  });
  assert.equal(schemas.explainBody.safeParse({ symbol: 'UNKNOWN', tf: 'M15', lang: 'en' }).success, false);
  assert.equal(schemas.explainBody.safeParse({ symbol: 'XAUUSD', tf: 'M15', lang: 'fr' }).success, false);
});

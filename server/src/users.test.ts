import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { verifyWsTokenSub } from './access.js';
import { openDatabase } from './db.js';
import { addTrade, deleteTrade, listTrades, updateTrade } from './journal.js';
import { createPriceAlert, deletePriceAlert, listPriceAlerts } from './priceAlerts.js';
import type { Provider } from './providers/index.js';
import { countPushSubscriptions, savePushSubscription } from './push.js';
import { OWNER, resolveUser } from './users.js';

const provider = {
  name: 'mock',
  symbols: ['XAUUSD'],
  getDigits: async () => 2,
  getCandles: async () => [{ time: 1000, open: 2652, high: 2653, low: 2651, close: 2652 }],
} as unknown as Provider;

const trade = { symbol: 'XAUUSD', tf: 'M15', dir: 'bull', grade: 'A', entry: 2650, stop: 2645, target: 2660, emotion: 'calm', note: '' } as const;

test('resolveUser maps missing and owner ids to the owner and rejects malformed ids', () => {
  assert.equal(resolveUser(undefined, 'abc'), OWNER);
  assert.equal(resolveUser('', 'abc'), OWNER);
  assert.equal(resolveUser('abc', 'abc'), OWNER);
  assert.equal(resolveUser('user_2-X', 'abc'), 'user_2-X');
  assert.equal(resolveUser('bad id!', 'abc'), null);
  assert.equal(resolveUser('x'.repeat(65), 'abc'), null);
});

test('verifyWsTokenSub returns the signed user id only for valid tokens', () => {
  const sign = (body: object, secret: string) => {
    const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
    return `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
  };
  assert.equal(verifyWsTokenSub(sign({ sub: 'u1', exp: 2000 }, 's'), 's', 1000), 'u1');
  assert.equal(verifyWsTokenSub(sign({ sub: 'u1', exp: 999 }, 's'), 's', 1000), null);
  assert.equal(verifyWsTokenSub(sign({ sub: 'u1', exp: 2000 }, 'other'), 's', 1000), null);
});

test('journal trades are isolated per user', async () => {
  const db = openDatabase(':memory:');
  try {
    const mine = await addTrade(provider, trade, db, 'alice');
    await addTrade(provider, trade, db, 'bob');

    assert.equal((await listTrades(provider, db, 'alice')).length, 1);
    assert.equal((await listTrades(provider, db, 'bob')).length, 1);
    assert.equal((await listTrades(provider, db, OWNER)).length, 0);

    await assert.rejects(() => updateTrade(mine.id, { note: 'hijack' }, db, 'bob'), /Trade not found/);
    await assert.rejects(() => deleteTrade(mine.id, db, 'bob'), /Trade not found/);
    await deleteTrade(mine.id, db, 'alice');
    assert.equal((await listTrades(provider, db, 'alice')).length, 0);
    assert.equal((await listTrades(provider, db, 'bob')).length, 1);
  } finally {
    db.close();
  }
});

test('price alerts and push subscriptions are isolated per user', () => {
  const db = openDatabase(':memory:');
  try {
    const input = { symbol: 'XAUUSD', tf: 'M15', condition: 'above', targetPrice: 2700, digits: 2, note: '' } as const;
    const a = createPriceAlert(input, db, 'alice');
    createPriceAlert(input, db, 'bob');
    assert.equal(listPriceAlerts(db, 'alice').length, 1);
    assert.throws(() => deletePriceAlert(a.id, db, 'bob'), /Alert not found/);
    assert.equal(listPriceAlerts(db, 'alice').length, 1);

    savePushSubscription({ endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } }, db, 'alice');
    assert.equal(countPushSubscriptions(db, 'alice'), 1);
    assert.equal(countPushSubscriptions(db, 'bob'), 0);
  } finally {
    db.close();
  }
});

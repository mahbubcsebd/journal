import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase } from './db.js';
import {
  createPriceAlert,
  deletePriceAlert,
  evaluateAlert,
  listActiveAlertPairs,
  listPriceAlerts,
  triggerAlertIfActive,
  updatePriceAlert,
} from './priceAlerts.js';
import { countPushSubscriptions, deletePushSubscription, getVapidConfig, listPushSubscriptions, savePushSubscription } from './push.js';
import type { Analysis, Candle, PriceAlert } from './types.js';

function makeAlert(overrides: Partial<PriceAlert> = {}): PriceAlert {
  return {
    id: 'a-1',
    symbol: 'XAUUSD',
    tf: 'M15',
    condition: 'above',
    targetPrice: 2660,
    digits: 2,
    note: '',
    active: true,
    createdAt: 1000,
    triggeredAt: null,
    ...overrides,
  };
}

function makeAnalysis(overrides: Partial<Analysis> = {}): Analysis {
  return {
    symbol: 'XAUUSD',
    tf: 'M15',
    lastTime: 2000,
    lastClose: 2655,
    atr: 4,
    trend: 'bull',
    swings: [],
    events: [],
    orderBlocks: [],
    breakers: [],
    fvgs: [],
    liquidity: [],
    inducements: [],
    sweeps: [],
    range: null,
    ote: null,
    sessions: [],
    htf: null,
    htfTrend: null,
    asia: null,
    judas: null,
    smt: null,
    levels: [],
    setup: null,
    setupNote: '',
    ...overrides,
  };
}

test('evaluateAlert triggers price level above and below conditions accurately', () => {
  const candle: Candle = { time: 2000, open: 2655, high: 2662, low: 2650, close: 2659 };
  const hitAbove = evaluateAlert(makeAlert({ condition: 'above', targetPrice: 2660 }), candle);
  assert.ok(hitAbove && hitAbove.includes('2660.00'));

  assert.equal(evaluateAlert(makeAlert({ condition: 'above', targetPrice: 2665 }), candle), null);
  const hitBelow = evaluateAlert(makeAlert({ condition: 'below', targetPrice: 2651 }), candle);
  assert.ok(hitBelow && hitBelow.includes('2651.00'));
  assert.equal(evaluateAlert(makeAlert({ condition: 'below', targetPrice: 2648 }), candle), null);
});

test('evaluateAlert detects OB and FVG zone entry while ignoring mitigated zones', () => {
  const analysis = makeAnalysis({
    orderBlocks: [
      {
        id: 'ob-mitigated',
        dir: 'bull',
        bottom: 2640,
        top: 2648,
        time: 1000,
        createdTime: 1100,
        origin: 'BOS',
        mitigated: true,
        factors: { displacement: true, fvg: true, sweep: false, goodLocation: true, fresh: false },
        score: 4,
      },
      {
        id: 'ob-fresh',
        dir: 'bear',
        bottom: 2662,
        top: 2668,
        time: 1200,
        createdTime: 1300,
        origin: 'BOS',
        mitigated: false,
        factors: { displacement: true, fvg: true, sweep: true, goodLocation: true, fresh: true },
        score: 5,
      },
    ],
    fvgs: [
      { id: 'fvg-1', dir: 'bull', bottom: 2635, top: 2642, time: 1400, mitigated: false },
    ],
  });

  // Touches mitigated OB only -> does not trigger OB alert.
  const atMitigated: Candle = { time: 2000, open: 2647, high: 2649, low: 2645, close: 2646 };
  assert.equal(evaluateAlert(makeAlert({ condition: 'zone_ob', targetPrice: null }), atMitigated, analysis), null);

  // Enters unmitigated bear OB -> triggers with score.
  const atFreshOb: Candle = { time: 2100, open: 2660, high: 2663, low: 2659, close: 2661 };
  const obMsg = evaluateAlert(makeAlert({ condition: 'zone_ob', targetPrice: null }), atFreshOb, analysis);
  assert.ok(obMsg && obMsg.includes('bearish OB') && obMsg.includes('5/5'));

  // Enters unmitigated FVG -> triggers.
  const atFvg: Candle = { time: 2200, open: 2643, high: 2644, low: 2641, close: 2642 };
  const fvgMsg = evaluateAlert(makeAlert({ condition: 'zone_fvg', targetPrice: null }), atFvg, analysis);
  assert.ok(fvgMsg && fvgMsg.includes('FVG'));
});

test('price alert SQLite CRUD, atomic trigger guard, and rearm work end to end', () => {
  const db = openDatabase(':memory:');
  try {
    const created = createPriceAlert(
      { symbol: 'XAUUSD', tf: 'M15', condition: 'above', targetPrice: 2700, digits: 2, note: 'Weekly high' },
      db,
    );
    assert.equal(created.active, true);
    assert.equal(listPriceAlerts(db).length, 1);
    assert.deepEqual(listActiveAlertPairs(db), [{ symbol: 'XAUUSD', tf: 'M15' }]);

    const firstTrigger = triggerAlertIfActive(created.id, 'XAUUSD M15 hit 2700', 5000, db);
    assert.ok(firstTrigger);
    assert.equal(firstTrigger.active, false);
    assert.equal(firstTrigger.triggeredAt, 5000);
    // Second concurrent trigger must return null.
    assert.equal(triggerAlertIfActive(created.id, 'duplicate', 5001, db), null);
    assert.equal(listActiveAlertPairs(db).length, 0);

    const rearmed = updatePriceAlert(created.id, { active: true }, db);
    assert.equal(rearmed.active, true);
    assert.equal(rearmed.triggeredAt, null);

    deletePriceAlert(created.id, db);
    assert.equal(listPriceAlerts(db).length, 0);
  } finally {
    db.close();
  }
});

test('VAPID config persists across calls and push subscriptions are stored and deleted cleanly', () => {
  const db = openDatabase(':memory:');
  try {
    const k1 = getVapidConfig(db);
    const k2 = getVapidConfig(db);
    assert.ok(k1.publicKey.length > 20);
    assert.equal(k1.publicKey, k2.publicKey);
    assert.equal(k1.privateKey, k2.privateKey);

    savePushSubscription({ endpoint: 'https://push.example/sub/1', keys: { p256dh: 'abc', auth: 'def' } }, db);
    assert.equal(countPushSubscriptions(db), 1);
    assert.equal(listPushSubscriptions(db)[0].endpoint, 'https://push.example/sub/1');

    deletePushSubscription('https://push.example/sub/1', db);
    assert.equal(countPushSubscriptions(db), 0);
  } finally {
    db.close();
  }
});

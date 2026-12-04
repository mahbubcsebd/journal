import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MODEL_VERSION } from './rules.js';
import { makeCandles } from './testData.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-reaction-'));
process.env.DATA_DIR = dir;

const { buildReactionModel, cachedReactionModel, clearReactionMemory, ensureReactionModel, isStale } = await import('./service.js');

test('build produces a versioned model covering the candles', async () => {
  const candles = makeCandles(900);
  const model = await buildReactionModel('XAUUSD', 'M15', { candles });
  assert.equal(model.version, MODEL_VERSION);
  assert.equal(model.from, candles[0].time);
  assert.equal(model.to, candles[candles.length - 1].time);
  assert.ok(model.touches > 20);
  assert.equal(model.overall.n, model.touches);
  assert.ok(model.validation.trainTouches + model.validation.testTouches === model.touches);
});

test('ensure builds once, persists, and concurrent callers share the build', async () => {
  const candles = makeCandles(900);
  const latest = candles[candles.length - 1].time;
  let loads = 0;
  const load = async () => {
    loads++;
    return { candles };
  };
  assert.equal(cachedReactionModel('EURUSD', 'M15'), null);
  const [a, b] = await Promise.all([
    ensureReactionModel('EURUSD', 'M15', latest, load),
    ensureReactionModel('EURUSD', 'M15', latest, load),
  ]);
  assert.equal(loads, 1);
  assert.equal(a.builtAt, b.builtAt);

  await ensureReactionModel('EURUSD', 'M15', latest, load);
  assert.equal(loads, 1, 'fresh model is served from cache');

  clearReactionMemory();
  const fromDb = cachedReactionModel('EURUSD', 'M15');
  assert.ok(fromDb, 'model survives a restart via the database');
  assert.equal(fromDb.touches, a.touches);
});

test('a model more than a day behind the newest candle is stale and rebuilt', async () => {
  const candles = makeCandles(900);
  const latest = candles[candles.length - 1].time;
  let loads = 0;
  const load = async () => {
    loads++;
    return { candles };
  };
  const model = await ensureReactionModel('GBPUSD', 'M15', latest, load);
  assert.equal(isStale(model, latest + 3600), false);
  assert.equal(isStale(model, latest + 86400 + 1), true);
  assert.equal(isStale({ ...model, version: MODEL_VERSION - 1 }, latest), true);
  await ensureReactionModel('GBPUSD', 'M15', latest + 86400 + 1, load);
  assert.equal(loads, 2);
});

test('cleanup', () => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows keeps the SQLite file locked until the process exits; the OS temp folder gets cleaned later.
  }
});

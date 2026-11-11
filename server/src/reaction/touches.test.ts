import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeCandles } from './testData.js';
import { htfAlign, locationOf, obScoreBucket, replayTouches } from './touches.js';

test('feature helpers', () => {
  assert.equal(htfAlign('support', 'bull'), 'with');
  assert.equal(htfAlign('support', 'bear'), 'against');
  assert.equal(htfAlign('resistance', 'bear'), 'with');
  assert.equal(htfAlign('support', 'neutral'), 'none');
  assert.equal(locationOf(10, 12), 'discount');
  assert.equal(locationOf(14, 12), 'premium');
  assert.equal(locationOf(14, null), 'none');
  assert.equal(obScoreBucket(2), 'low');
  assert.equal(obScoreBucket(3), 'mid');
  assert.equal(obScoreBucket(5), 'high');
  assert.equal(obScoreBucket(null), 'na');
});

test('replay finds touches and does not mutate candles', async () => {
  const candles = makeCandles(900);
  const snapshot = candles.map((c) => ({ ...c }));
  const touches = await replayTouches(candles, 'XAUUSD', 'M15');
  assert.deepEqual(candles, snapshot);
  assert.ok(touches.length > 20, `expected touches, got ${touches.length}`);
  for (const t of touches) {
    assert.ok(['react', 'fail', 'timeout'].includes(t.outcome));
    assert.ok(t.penetration >= 0 && t.mfeAtr >= 0);
    assert.equal(t.outcome === 'react', t.barsToReact !== null);
  }
});

test('no look-ahead: cutting the data never changes an earlier touch or its features', async () => {
  const candles = makeCandles(900);
  const full = await replayTouches(candles, 'XAUUSD', 'M15');
  const cut = await replayTouches(candles.slice(0, 700), 'XAUUSD', 'M15');
  assert.ok(cut.length > 0);
  const id = (t: (typeof full)[number]) => `${t.time}|${t.group}|${t.kind}|${t.side}|${t.features.touchNo}`;
  const fullById = new Map(full.map((t) => [id(t), t]));
  for (const t of cut) {
    const twin = fullById.get(id(t));
    assert.ok(twin, `touch ${id(t)} vanished when more data was added`);
    assert.equal(twin.outcome, t.outcome);
    assert.deepEqual(twin.features, t.features);
  }
});

test('too little data yields no touches', async () => {
  assert.deepEqual(await replayTouches(makeCandles(100), 'XAUUSD', 'M15'), []);
});

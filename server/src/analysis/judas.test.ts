import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Candle } from '../types.js';
import { findJudas, type JudasRules } from './judas.js';

const RULES: JudasRules = { asiaFrom: 0, asiaTo: 6, untilHour: 12, reclaimBars: 6 };
const DAY0 = 20000 * 86400;
const M15 = 900;

const bar = (i: number, high: number, low: number, close: number): Candle => ({ time: DAY0 + i * M15, open: close, high, low, close });
/** 24 quiet M15 candles between 100 and 110 = the whole Asian session. */
const asiaSession = () => Array.from({ length: 24 }, (_, i) => bar(i, 110, 100, 105));

test('sweep of the Asian high that closes back inside is a bearish Judas swing', () => {
  const c = [...asiaSession(), bar(28, 109, 104, 106), bar(29, 112, 106, 111), bar(30, 113, 107, 108), bar(31, 109, 103, 104)];
  const { asia, judas } = findJudas(c, RULES);
  assert.deepEqual({ high: asia?.high, low: asia?.low }, { high: 110, low: 100 });
  assert.deepEqual(judas, { dir: 'bear', side: 'high', level: 110, extreme: 113, time: DAY0 + 30 * M15 });
});

test('sweep of the Asian low is a bullish Judas swing', () => {
  const c = [...asiaSession(), bar(28, 104, 97, 102)];
  assert.deepEqual(findJudas(c, RULES).judas, { dir: 'bull', side: 'low', level: 100, extreme: 97, time: DAY0 + 28 * M15 });
});

test('a break that never closes back inside is a breakout, not a Judas swing', () => {
  const c = [...asiaSession(), ...Array.from({ length: 8 }, (_, i) => bar(28 + i, 113 + i, 111 + i, 112 + i))];
  const { asia, judas } = findJudas(c, RULES);
  assert.equal(asia?.high, 110);
  assert.equal(judas, null);
});

test('a later close beyond the false move cancels it', () => {
  const c = [...asiaSession(), bar(28, 112, 106, 108), bar(29, 115, 108, 114)];
  assert.equal(findJudas(c, RULES).judas, null);
});

test('no range while the Asian session is still forming', () => {
  assert.deepEqual(findJudas(asiaSession().slice(0, 10), RULES), { asia: null, judas: null });
});

test('a break after the window is ignored', () => {
  const c = [...asiaSession(), bar(50, 112, 106, 108)];
  assert.equal(findJudas(c, RULES).judas, null);
});

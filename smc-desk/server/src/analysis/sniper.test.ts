import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CheckKey, Setup } from '../types.js';
import { isSniper, sniperGrade } from './sniper.js';

const ALL: CheckKey[] = ['structure', 'htf', 'location', 'displacement', 'fvg', 'sweep', 'fresh', 'killzone', 'judas', 'nyo', 'inducement', 'smt'];
const mk = (grade: 'A' | 'B' | 'C', ...on: CheckKey[]): Setup =>
  ({ grade, checks: ALL.map((key) => ({ key, ok: on.includes(key) })) }) as Setup;

test('A+ needs all three cores plus grade A', () => {
  assert.equal(sniperGrade(mk('A', 'htf', 'sweep', 'fvg', 'location')).tier, 'aplus');
  assert.equal(sniperGrade(mk('B', 'htf', 'sweep', 'fvg', 'location')).tier, 'sniper');
  assert.equal(isSniper(mk('B', 'htf', 'sweep', 'fvg', 'location')), true);
});

test('trigger core needs both sweep and fvg', () => {
  const g = sniperGrade(mk('A', 'htf', 'sweep', 'location'));
  assert.equal(g.tier, 'partial');
  assert.equal(g.cores, 2);
  assert.equal(g.missing, 'fvg');
  assert.equal(isSniper(mk('A', 'htf', 'sweep', 'location')), false);
});

test('missing follows pillar order bias → trigger → precision', () => {
  assert.equal(sniperGrade(mk('A', 'sweep', 'fvg', 'location')).missing, 'htf');
});

test('weak with one or zero cores', () => {
  assert.equal(sniperGrade(mk('C', 'htf')).tier, 'weak');
  assert.equal(sniperGrade(mk('C')).cores, 0);
});

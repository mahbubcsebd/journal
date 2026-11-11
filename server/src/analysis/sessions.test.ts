import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inSession, isKillzone, openHourUtc, sessionRule, utcOffset } from './sessions.js';

const at = (iso: string) => Date.parse(iso) / 1000;
const london = sessionRule('london');
const newyork = sessionRule('newyork');
const asia = sessionRule('asia');

test('winter: London opens 07:00 UTC, New York 12:00 UTC', () => {
  const t = at('2026-11-11T00:00:00Z');
  assert.equal(openHourUtc(london, t), 7);
  assert.equal(openHourUtc(newyork, t), 12);
  assert.equal(inSession(newyork, at('2026-11-11T12:00:00Z')), true);
  assert.equal(inSession(newyork, at('2026-11-11T11:59:00Z')), false);
  assert.equal(inSession(newyork, at('2026-11-11T15:00:00Z')), false);
});

test('summer: both open one hour earlier in UTC', () => {
  const t = at('2026-07-01T00:00:00Z');
  assert.equal(openHourUtc(london, t), 6);
  assert.equal(openHourUtc(newyork, t), 11);
  assert.equal(inSession(london, at('2026-07-01T06:30:00Z')), true);
  assert.equal(inSession(london, at('2026-07-01T09:00:00Z')), false);
});

test('US and UK switch on different dates', () => {
  // 2026: US starts 8 March, UK starts 29 March; UK ends 25 October, US ends 1 November.
  const midMarch = at('2026-03-16T00:00:00Z');
  assert.equal(openHourUtc(newyork, midMarch), 11);
  assert.equal(openHourUtc(london, midMarch), 7);
  const lateOctober = at('2026-10-28T00:00:00Z');
  assert.equal(openHourUtc(newyork, lateOctober), 11);
  assert.equal(openHourUtc(london, lateOctober), 7);
});

test('the switch happens at the exact hour', () => {
  assert.equal(utcOffset('newyork', at('2026-03-08T06:59:59Z')), -5 * 3600);
  assert.equal(utcOffset('newyork', at('2026-03-08T07:00:00Z')), -4 * 3600);
  assert.equal(utcOffset('newyork', at('2026-11-01T06:00:00Z')), -5 * 3600);
  assert.equal(utcOffset('london', at('2026-03-29T01:00:00Z')), 3600);
  assert.equal(utcOffset('london', at('2026-10-25T01:00:00Z')), 0);
});

test('Asia never moves; it is not a kill zone', () => {
  assert.equal(inSession(asia, at('2026-07-01T05:59:00Z')), true);
  assert.equal(inSession(asia, at('2026-01-01T05:59:00Z')), true);
  assert.equal(isKillzone(at('2026-01-01T03:00:00Z')), false);
  assert.equal(isKillzone(at('2026-01-01T08:00:00Z')), true);
  assert.equal(isKillzone(at('2026-01-01T13:00:00Z')), true);
  assert.equal(isKillzone(at('2026-01-01T17:00:00Z')), false);
});

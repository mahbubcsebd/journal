import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';
import { corsOptions, keyMatches, originAllowed, wsKeyFromRequest } from './access.js';

test('keyMatches accepts only the exact key', () => {
  assert.equal(keyMatches('secret-key-1234567', 'secret-key-1234567'), true);
  assert.equal(keyMatches('secret-key-123456', 'secret-key-1234567'), false);
  assert.equal(keyMatches(undefined, 'secret-key-1234567'), false);
  assert.equal(keyMatches('', 'secret-key-1234567'), false);
});

test('keyMatches lets everything through when no key is configured', () => {
  assert.equal(keyMatches(undefined, ''), true);
  assert.equal(keyMatches('anything', ''), true);
});

test('wsKeyFromRequest reads ?key= from the upgrade URL', () => {
  assert.equal(wsKeyFromRequest({ url: '/ws?key=abc%2B1' } as IncomingMessage), 'abc+1');
  assert.equal(wsKeyFromRequest({ url: '/ws' } as IncomingMessage), null);
});

test('corsOptions is open when CORS_ORIGINS is empty and a list otherwise', () => {
  assert.deepEqual(corsOptions(''), {});
  assert.deepEqual(corsOptions(' https://a.vercel.app/ , https://b.com ').origin, ['https://a.vercel.app', 'https://b.com']);
});

test('originAllowed checks browser origins against the list', () => {
  const list = 'https://a.vercel.app';
  assert.equal(originAllowed('https://a.vercel.app', list), true);
  assert.equal(originAllowed('https://evil.example', list), false);
  assert.equal(originAllowed(undefined, list), true);
  assert.equal(originAllowed('https://evil.example', ''), true);
});

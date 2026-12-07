import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { APICallError, RetryError } from 'ai';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { type ChatEvent, describeApiError, runAgent } from './agent.js';
import { makeChatBody } from '../routesChat.js';
import type { Analysis } from '../types.js';
import { createChatLimiter } from './rateLimit.js';
import { summarizeAnalysis, toToolText } from './summarize.js';
import { runTool, type ToolEnv } from './tools.js';

const symbols = ['XAUUSD', 'EURUSD'];
const baseEnv = (getJson: ToolEnv['getJson']): ToolEnv => ({ getJson, symbols, defaultSymbol: 'XAUUSD', defaultTf: 'M15' });

describe('runTool', () => {
  it('defaults symbol/tf from context and hits the right endpoint', async () => {
    const paths: string[] = [];
    const env = baseEnv(async (p) => {
      paths.push(p);
      return { events: [] };
    });
    const r = await runTool(env, 'get_news', {});
    assert.equal(r.isError, false);
    assert.equal(paths[0], '/api/news?symbol=XAUUSD');
  });

  it('rejects unknown symbol without calling the API', async () => {
    let called = false;
    const env = baseEnv(async () => {
      called = true;
      return {};
    });
    const r = await runTool(env, 'get_news', { symbol: 'DOGE' });
    assert.equal(r.isError, true);
    assert.equal(called, false);
  });

  it('turns a failing endpoint into an error result instead of throwing', async () => {
    const env = baseEnv(async () => {
      throw new Error('bridge down');
    });
    const r = await runTool(env, 'get_risk_guard', {});
    assert.equal(r.isError, true);
    assert.match(r.content, /bridge down/);
  });

  it('flags unknown tools', async () => {
    const r = await runTool(baseEnv(async () => ({})), 'nope', {});
    assert.equal(r.isError, true);
  });
});

describe('summarize', () => {
  it('truncates oversized tool text', () => {
    const text = toToolText({ a: 'x'.repeat(500) }, 100);
    assert.ok(text.includes('truncated'));
    assert.ok(text.length < 200);
  });

  it('keeps only live zones nearest to price', () => {
    const ob = (id: string, top: number, mitigated: boolean) => ({
      id, dir: 'bull', top, bottom: top - 1, time: 0, createdTime: 0, origin: 'BOS', mitigated,
      factors: {}, score: 3,
    });
    const a = {
      symbol: 'XAUUSD', tf: 'M15', lastClose: 100, lastTime: 1, atr: 1, trend: 'bull', htf: null, htfTrend: null,
      range: null, ote: null, setup: null, setupNote: 'x', asia: null, judas: null, smt: null,
      orderBlocks: [ob('far', 500, false), ob('mit', 100, true), ob('near', 101, false)],
      fvgs: [], liquidity: [], events: [], sweeps: [], levels: [],
    } as unknown as Analysis;
    const s = summarizeAnalysis(a);
    assert.equal(s.orderBlocks.length, 2);
    assert.equal(s.orderBlocks[0]?.top, 101);
  });
});

describe('chat limiter', () => {
  it('blocks past the per-minute limit and recovers', () => {
    let t = 0;
    const check = createChatLimiter(2, 100, () => t);
    assert.ok(check('a').allowed);
    assert.ok(check('a').allowed);
    assert.equal(check('a').allowed, false);
    assert.ok(check('b').allowed);
    t += 61_000;
    assert.ok(check('a').allowed);
  });

  it('enforces the daily cap', () => {
    const check = createChatLimiter(10, 2, () => 0);
    check('a');
    check('b');
    assert.equal(check('c').allowed, false);
  });
});

describe('runAgent (AI SDK)', () => {
  const fr = (unified: 'stop' | 'tool-calls' | 'length' | 'content-filter' | 'error' | 'interrupted' | 'other') => ({ unified, raw: unified });
  const use = (i: number, o: number) => ({
    inputTokens: { total: i, noCache: i, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: o, text: o, reasoning: 0 },
  });

  it('runs a tool then streams the answer, mapping fullStream to ChatEvents', async () => {
    let call = 0;
    const model = new MockLanguageModelV4({
      doStream: async () => {
        call++;
        if (call === 1)
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'stream-start', warnings: [] },
                { type: 'tool-call', toolCallId: 't1', toolName: 'get_news', input: '{}' },
                { type: 'finish', finishReason: fr('tool-calls'), usage: use(1, 1) },
              ],
            }),
          };
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'stream-start', warnings: [] },
              { type: 'text-start', id: '0' },
              { type: 'text-delta', id: '0', delta: 'No ' },
              { type: 'text-delta', id: '0', delta: 'red news.' },
              { type: 'text-end', id: '0' },
              { type: 'finish', finishReason: fr('stop'), usage: use(1, 2) },
            ],
          }),
        };
      },
    });
    const paths: string[] = [];
    const events: ChatEvent[] = [];
    await runAgent({
      history: [{ role: 'user', content: 'any news?' }],
      context: { symbol: 'XAUUSD', tf: 'M15' },
      env: baseEnv(async (p) => {
        paths.push(p);
        return { events: [] };
      }),
      emit: (e) => events.push(e),
      model,
    });
    assert.deepEqual(
      events.map((e) => e.type),
      ['tool', 'text', 'text', 'done'],
    );
    assert.equal(events.find((e) => e.type === 'tool')?.name, 'get_news');
    assert.equal(paths[0], '/api/news?symbol=XAUUSD');
    const text = events.flatMap((e) => (e.type === 'text' ? [e.text] : [])).join('');
    assert.equal(text, 'No red news.');
  });

  it('reports a content-filter block as an error event', async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            { type: 'finish', finishReason: fr('content-filter'), usage: use(1, 0) },
          ],
        }),
      }),
    });
    const events: ChatEvent[] = [];
    await runAgent({
      history: [{ role: 'user', content: 'hi' }],
      context: { symbol: 'XAUUSD', tf: 'M15' },
      env: baseEnv(async () => ({})),
      emit: (e) => events.push(e),
      model,
    });
    assert.equal(events.some((e) => e.type === 'error'), true);
    assert.equal(events.some((e) => e.type === 'done'), false);
  });

  it('describeApiError unwraps a RetryError to the underlying status message', () => {
    const wrap = (status: number, message: string) =>
      new RetryError({
        message: `Failed after 3 attempts. Last error: ${message}`,
        reason: 'maxRetriesExceeded',
        errors: [new APICallError({ message, url: 'https://x', requestBodyValues: {}, statusCode: status, isRetryable: status >= 500 })],
      });
    assert.match(describeApiError(wrap(429, 'high demand')), /quota/i);
    assert.match(describeApiError(wrap(401, 'API key not valid')), /key invalid or missing/i);
    assert.doesNotMatch(describeApiError(wrap(503, 'high demand')), /Failed after/);
  });
});

describe('chat body schema', () => {
  const schema = makeChatBody(symbols);
  const ctx = { symbol: 'XAUUSD', tf: 'M15' };

  it('accepts a valid request', () => {
    assert.ok(schema.safeParse({ messages: [{ role: 'user', content: 'hi' }], context: ctx }).success);
  });

  it('rejects when the last message is not from the user', () => {
    assert.equal(schema.safeParse({ messages: [{ role: 'assistant', content: 'hi' }], context: ctx }).success, false);
  });

  it('rejects unknown symbol and oversized message', () => {
    assert.equal(schema.safeParse({ messages: [{ role: 'user', content: 'hi' }], context: { ...ctx, symbol: 'X' } }).success, false);
    assert.equal(schema.safeParse({ messages: [{ role: 'user', content: 'a'.repeat(5000) }], context: ctx }).success, false);
  });
});

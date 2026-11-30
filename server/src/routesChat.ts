import type { Express, Response } from 'express';
import { z } from 'zod';
import { type ChatEvent, describeApiError, runAgent } from './chat/agent.js';
import { DAILY_MESSAGE_LIMIT, MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS, RATE_LIMIT_PER_MINUTE } from './chat/config.js';
import { getGeminiKey } from './chat/gemini.js';
import { createChatLimiter } from './chat/rateLimit.js';
import type { GetJson } from './chat/tools.js';
import { ACCESS_KEY, KEY_HEADER } from './access.js';
import { formatZodError } from './schemas.js';
import { TIMEFRAMES, type TF } from './types.js';
import { USER_HEADER, userOf } from './users.js';

export interface ChatRouteDeps {
  app: Express;
  symbols: readonly string[];
  port: number;
}

export function makeChatBody(symbols: readonly string[]) {
  return z.strictObject({
    messages: z
      .array(
        z.strictObject({
          role: z.enum(['user', 'assistant']),
          content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
        }),
      )
      .min(1)
      .max(MAX_HISTORY_MESSAGES)
      .refine((m) => m[m.length - 1]?.role === 'user', 'last message must be from the user'),
    context: z.strictObject({
      symbol: z.string().refine((s) => symbols.includes(s), 'unknown symbol'),
      tf: z.enum(TIMEFRAMES as [TF, ...TF[]]),
      tab: z.string().max(30).optional(),
    }),
  });
}

function send(res: Response, event: ChatEvent) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

/** Loopback reader for our own API, so tools reuse the exact logic the dashboard uses. */
function loopback(port: number, user: string): GetJson {
  // Tools read the asking user's own journal and alerts, never another user's.
  const headers: Record<string, string> = { [USER_HEADER]: user };
  if (ACCESS_KEY) headers[KEY_HEADER] = ACCESS_KEY;
  return async (path) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
    const body: unknown = await res.json();
    if (!res.ok) {
      const message = (body as { error?: string }).error ?? `HTTP ${res.status}`;
      throw new Error(`${path.split('?')[0]}: ${message}`);
    }
    return body;
  };
}

export function registerChatRoutes({ app, symbols, port }: ChatRouteDeps) {
  const body = makeChatBody(symbols);
  const limiter = createChatLimiter(RATE_LIMIT_PER_MINUTE, DAILY_MESSAGE_LIMIT);

  app.get('/api/chat/status', (_req, res) => res.json({ enabled: Boolean(getGeminiKey()) }));

  app.post('/api/chat', async (req, res) => {
    if (!getGeminiKey()) {
      return res.status(503).json({ error: 'Chat is off: set GEMINI_API_KEY in server/.env.' });
    }
    const parsed = body.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: formatZodError(parsed.error) });
    const user = userOf(res);
    // Behind the Journal proxy every request shares one IP, so limit per user.
    const decision = limiter(`user:${user}`);
    if (!decision.allowed) return res.status(429).json({ error: decision.reason });

    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.flushHeaders();

    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const { messages, context } = parsed.data;
    try {
      await runAgent({
        history: messages,
        context,
        env: { getJson: loopback(port, user), symbols, defaultSymbol: context.symbol, defaultTf: context.tf },
        emit: (event) => send(res, event),
        signal: abort.signal,
      });
    } catch (err) {
      if (!abort.signal.aborted) {
        console.error('[chat]', err);
        send(res, { type: 'error', message: describeApiError(err) });
      }
    } finally {
      res.end();
    }
  });
}

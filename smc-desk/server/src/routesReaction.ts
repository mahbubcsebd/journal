import type { Express, Response } from 'express';
import type { z } from 'zod';
import { analyze } from './analysis/engine.js';
import { loadCheckWeights } from './db.js';
import type { Provider } from './providers/index.js';
import { buildBrief } from './reaction/live.js';
import { ensureReactionModel } from './reaction/service.js';
import { formatZodError, type makeServerSchemas } from './schemas.js';
import { loadReactionInputs, type MarketHub } from './stream.js';
import { DISPLAY_HTF } from './types.js';

export interface ReactionRouteDeps {
  app: Express;
  provider: Provider;
  hub: MarketHub;
  schemas: ReturnType<typeof makeServerSchemas>;
}

function parseInput<T>(schema: z.ZodType<T>, input: unknown): { ok: true; data: T } | { ok: false; error: string } {
  const res = schema.safeParse(input);
  return res.success ? { ok: true, data: res.data } : { ok: false, error: formatZodError(res.error) };
}

function fail(res: Response, status: number, err: unknown) {
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

export function registerReactionRoutes({ app, provider, hub, schemas }: ReactionRouteDeps) {
  /** Ranked zones above and below price with their historical reaction odds. */
  app.get('/api/reaction-zones', async (req, res) => {
    const q = parseInput(schemas.reactionQuery, req.query);
    if (!q.ok) return fail(res, 400, q.error);
    const { symbol, tf } = q.data;
    try {
      const inputs = await loadReactionInputs(provider, symbol, tf);
      const latest = inputs.candles[inputs.candles.length - 1]?.time ?? 0;
      const [model, bias, peerCandles] = await Promise.all([
        ensureReactionModel(symbol, tf, latest, async () => inputs),
        hub.getBias(symbol),
        hub.getPeerCandles(symbol, tf),
      ]);
      const htf = DISPLAY_HTF[tf]; // user-facing higher timeframe (matches the split pane + chat).
      const analysis = analyze(inputs.candles, {
        symbol,
        tf,
        htf,
        htfTrend: htf ? bias[htf] : null,
        peerCandles,
        checkWeights: loadCheckWeights(symbol, tf) ?? undefined,
      });
      res.json({ brief: buildBrief(analysis, model, inputs.candles) });
    } catch (err) {
      fail(res, 502, err);
    }
  });

  /** The fitted study itself: rates per kind, feature lifts and out-of-sample validation. */
  app.get('/api/reaction-report', async (req, res) => {
    const q = parseInput(schemas.reactionQuery, req.query);
    if (!q.ok) return fail(res, 400, q.error);
    const { symbol, tf } = q.data;
    try {
      const inputs = await loadReactionInputs(provider, symbol, tf);
      const latest = inputs.candles[inputs.candles.length - 1]?.time ?? 0;
      res.json(await ensureReactionModel(symbol, tf, latest, async () => inputs));
    } catch (err) {
      fail(res, 502, err);
    }
  });
}

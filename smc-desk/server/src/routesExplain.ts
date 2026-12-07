import type { Express, Response } from 'express';
import type { z } from 'zod';
import { explainSetupWithGemini, formatExplainError, isExplainConfigured } from './aiExplain.js';
import { analyze } from './analysis/engine.js';
import { loadCheckWeights } from './db.js';
import type { Provider } from './providers/index.js';
import { buildBrief } from './reaction/live.js';
import { ensureReactionModel } from './reaction/service.js';
import { formatZodError, type makeServerSchemas } from './schemas.js';
import { HISTORY, loadReactionInputs, syncCandles, type MarketHub } from './stream.js';
import { DISPLAY_HTF } from './types.js';

export interface ExplainRouteDeps {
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

export function registerExplainRoutes({ app, provider, hub, schemas }: ExplainRouteDeps) {
  /** Explains the current live or replay setup in English or Bangla using Gemini when configured. */
  app.post('/api/explain', async (req, res) => {
    const body = parseInput(schemas.explainBody, req.body);
    if (!body.ok) return fail(res, 400, body.error);
    const { symbol, tf, lang, until } = body.data;

    if (!isExplainConfigured()) {
      res.json({
        configured: false,
        lang,
        model: null,
        text: null,
        generatedAt: Date.now(),
      });
      return;
    }

    try {
      const [all, digits, peerCandles] = await Promise.all([
        syncCandles(provider, symbol, tf, HISTORY),
        provider.getDigits(symbol),
        hub.getPeerCandles(symbol, tf, HISTORY),
      ]);

      if (until !== undefined) {
        const analysis = analyze(all.filter((c) => c.time <= until), {
          symbol,
          tf,
          peerCandles: peerCandles?.filter((c) => c.time <= until),
        });
        res.json(await explainSetupWithGemini({ analysis, digits, lang }));
        return;
      }

      const htf = DISPLAY_HTF[tf]; // user-facing higher timeframe (matches the split pane + chat).
      const [bias, reactionInputs] = await Promise.all([
        hub.getBias(symbol),
        loadReactionInputs(provider, symbol, tf).catch(() => null),
      ]);
      const checkWeights = loadCheckWeights(symbol, tf) ?? undefined;
      const closed = all.slice(0, -1);
      const analysis = analyze(closed, {
        symbol,
        tf,
        htf,
        htfTrend: htf ? bias[htf] : null,
        peerCandles,
        checkWeights,
      });

      const latest = reactionInputs?.candles[reactionInputs.candles.length - 1]?.time ?? 0;
      const reaction = reactionInputs
        ? buildBrief(
            analysis,
            await ensureReactionModel(symbol, tf, latest, async () => reactionInputs),
            reactionInputs.candles,
          )
        : null;

      res.json(await explainSetupWithGemini({ analysis, digits, lang, bias, reaction }));
    } catch (err) {
      fail(res, 502, formatExplainError(err));
    }
  });
}


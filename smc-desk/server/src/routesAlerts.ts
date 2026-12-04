import type { Express, Response } from 'express';
import type { z } from 'zod';
import { createPriceAlert, deletePriceAlert, listPriceAlerts, updatePriceAlert } from './priceAlerts.js';
import type { Provider } from './providers/index.js';
import { countPushSubscriptions, deletePushSubscription, getVapidConfig, savePushSubscription } from './push.js';
import { getDb } from './db.js';
import { formatZodError, type makeServerSchemas } from './schemas.js';
import type { TF } from './types.js';
import { userOf } from './users.js';

export interface AlertRouteDeps {
  app: Express;
  provider: Provider;
  schemas: ReturnType<typeof makeServerSchemas>;
  pinStream: (symbol: string, tf: TF) => void;
}

function parseInput<T>(schema: z.ZodType<T>, input: unknown): { ok: true; data: T } | { ok: false; error: string } {
  const res = schema.safeParse(input);
  return res.success ? { ok: true, data: res.data } : { ok: false, error: formatZodError(res.error) };
}

function fail(res: Response, status: number, err: unknown) {
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

export function registerAlertRoutes({ app, provider, schemas, pinStream }: AlertRouteDeps) {
  app.get('/api/alerts', (_req, res) => {
    res.json({ alerts: listPriceAlerts(getDb(), userOf(res)) });
  });

  app.post('/api/alerts', async (req, res) => {
    const body = parseInput(schemas.createAlertBody, req.body);
    if (!body.ok) return fail(res, 400, body.error);
    try {
      const digits = await provider.getDigits(body.data.symbol);
      const alert = createPriceAlert({ ...body.data, digits }, getDb(), userOf(res));
      pinStream(alert.symbol, alert.tf);
      res.json({ alert });
    } catch (err) {
      fail(res, 400, err);
    }
  });

  app.patch('/api/alerts/:id', (req, res) => {
    const params = parseInput(schemas.tradeIdParams, req.params);
    if (!params.ok) return fail(res, 400, params.error);
    const body = parseInput(schemas.patchAlertBody, req.body);
    if (!body.ok) return fail(res, 400, body.error);
    try {
      const alert = updatePriceAlert(params.data.id, body.data, getDb(), userOf(res));
      if (alert.active) pinStream(alert.symbol, alert.tf);
      res.json({ alert });
    } catch (err) {
      fail(res, 404, err);
    }
  });

  app.delete('/api/alerts/:id', (req, res) => {
    const params = parseInput(schemas.tradeIdParams, req.params);
    if (!params.ok) return fail(res, 400, params.error);
    try {
      deletePriceAlert(params.data.id, getDb(), userOf(res));
      res.json({ ok: true });
    } catch (err) {
      fail(res, 404, err);
    }
  });

  app.get('/api/push/public-key', (_req, res) => {
    const { publicKey } = getVapidConfig();
    res.json({ publicKey, subscribedCount: countPushSubscriptions(getDb(), userOf(res)) });
  });

  app.post('/api/push/subscribe', (req, res) => {
    const body = parseInput(schemas.pushSubscribeBody, req.body);
    if (!body.ok) return fail(res, 400, body.error);
    savePushSubscription(body.data, getDb(), userOf(res));
    res.json({ ok: true });
  });

  app.delete('/api/push/subscribe', (req, res) => {
    const body = parseInput(schemas.pushUnsubscribeBody, req.body);
    if (!body.ok) return fail(res, 400, body.error);
    deletePushSubscription(body.data.endpoint, getDb(), userOf(res));
    res.json({ ok: true });
  });
}


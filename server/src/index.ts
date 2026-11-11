import 'dotenv/config';
import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { z } from 'zod';
import { notifyFeed, telegramEnabled, watchList } from './alerts.js';
import { analyze } from './analysis/engine.js';
import { getBacktestRun, loadCheckWeights, saveBacktestRun, saveCheckWeights } from './db.js';
import { addTrade, deleteTrade, listTrades, updateTrade } from './journal.js';
import { analyzeJournal } from './journalAnalytics.js';
import { getEconomicNews } from './news.js';
import { riskGuardHandler } from './riskGuard.js';
import {
  createPriceAlert,
  deletePriceAlert,
  listActiveAlertPairs,
  listPriceAlerts,
  updatePriceAlert,
} from './priceAlerts.js';
import { countPushSubscriptions, deletePushSubscription, getVapidConfig, savePushSubscription } from './push.js';
import { createProvider } from './providers/index.js';
import { calculatePositionSize } from './risk.js';
import { formatZodError, makeServerSchemas } from './schemas.js';
import { HISTORY, HTF, MarketHub, type Stream, syncCandles } from './stream.js';
import type { ScanRow, ServerMessage, TF } from './types.js';
import { TIMEFRAMES } from './types.js';
import { backtestWithWalkForward } from './walkForward.js';

const PORT = Number(process.env.PORT ?? 4000);
const provider = createProvider();
const hub = new MarketHub(provider);

// ---- HTTP ------------------------------------------------------------------
const app = express();
app.use(cors());
app.use(express.json({ limit: '512kb' }));

const schemas = makeServerSchemas(provider.symbols);
const parseInput = <T>(schema: z.ZodType<T>, input: unknown): { ok: true; data: T } | { ok: false; error: string } => {
  const res = schema.safeParse(input);
  return res.success ? { ok: true, data: res.data } : { ok: false, error: formatZodError(res.error) };
};
const fail = (res: express.Response, status: number, err: unknown) =>
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });

app.get('/api/health', (_req, res) => res.json({ ok: true, source: provider.name }));
app.get('/api/meta', (_req, res) =>
  res.json({ source: provider.name, symbols: provider.symbols, timeframes: TIMEFRAMES, telegram: telegramEnabled }),
);

app.get('/api/risk-guard', riskGuardHandler(provider));

app.get('/api/account', async (req, res) => {
  const q = parseInput(schemas.accountQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  try {
    res.json(await provider.getAccountSnapshot(q.data.days));
  } catch (err) {
    fail(res, 502, err);
  }
});

app.get('/api/news', async (req, res) => {
  const q = parseInput(schemas.newsQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  try {
    res.json(await getEconomicNews(q.data.symbol));
  } catch (err) {
    fail(res, 502, err);
  }
});

app.get('/api/symbol-info', async (req, res) => {
  const q = parseInput(schemas.newsQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  try {
    res.json({ info: await provider.getSymbolInfo(q.data.symbol) });
  } catch (err) {
    fail(res, 502, err);
  }
});

app.get('/api/position-size', async (req, res) => {
  const q = parseInput(schemas.positionSizeQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  try {
    const info = await provider.getSymbolInfo(q.data.symbol);
    res.json(calculatePositionSize(q.data.symbol, q.data.entry, q.data.stop, q.data.balance, q.data.riskPct, info));
  } catch (err) {
    fail(res, 502, err);
  }
});

/** Full analysis. With ?until=<candle time> it analyses history up to that candle (replay mode). */
app.get('/api/analysis', async (req, res) => {
  const q = parseInput(schemas.analysisQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { symbol, tf, until } = q.data;
  try {
    const all = await syncCandles(provider, symbol, tf, HISTORY);
    if (until !== undefined) {
      return res.json({ analysis: analyze(all.filter((c) => c.time <= until), { symbol, tf }) });
    }
    const bias = await hub.getBias(symbol);
    const htf = HTF[tf];
    const checkWeights = loadCheckWeights(symbol, tf) ?? undefined;
    res.json({ analysis: analyze(all.slice(0, -1), { symbol, tf, htf, htfTrend: htf ? bias[htf] : null, checkWeights }), bias });
  } catch (err) {
    fail(res, 502, err);
  }
});

app.get('/api/backtest', async (req, res) => {
  const q = parseInput(schemas.backtestQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { symbol, tf, spread = 0, commissionR = 0, partialTp = false, breakEven = false } = q.data;
  const config = { spread, commissionR, partialTp, breakEven };
  try {
    const candles = (await syncCandles(provider, symbol, tf, HISTORY)).slice(0, -1);
    const htf = HTF[tf];
    const htfCandles = htf ? (await syncCandles(provider, symbol, htf, HISTORY)).slice(0, -1) : undefined;
    const lastLtf = candles[candles.length - 1]?.time ?? 0;
    const lastHtf = htfCandles?.[htfCandles.length - 1]?.time ?? 0;
    const key = `v4:${symbol}:${tf}:${lastLtf}:${lastHtf}:sp=${spread}:cm=${commissionR}:ptp=${partialTp}:be=${breakEven}`;
    let result = getBacktestRun(key);
    if (!result) {
      result = await backtestWithWalkForward(candles, symbol, tf, await provider.getDigits(symbol), { config, htfCandles });
      saveBacktestRun(key, result);
    }
    if (result.stats.trades >= 10) saveCheckWeights(symbol, tf, result.weights);
    res.json(result);
  } catch (err) {
    fail(res, 502, err);
  }
});

const scanCache = new Map<string, { at: number; rows: ScanRow[] }>();

app.get('/api/scan', async (req, res) => {
  const q = parseInput(schemas.scanQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { tfs } = q.data;
  const key = tfs.join(',');
  const hit = scanCache.get(key);
  if (hit && Date.now() - hit.at < 20000) return res.json({ rows: hit.rows });
  try {
    const rows: ScanRow[] = [];
    for (const symbol of provider.symbols) {
      const bias = await hub.getBias(symbol);
      const digits = await provider.getDigits(symbol);
      for (const tf of tfs) {
        const candles = await provider.getCandles(symbol, tf, 800);
        const htf = HTF[tf];
        const checkWeights = loadCheckWeights(symbol, tf) ?? undefined;
        const a = analyze(candles.slice(0, -1), { symbol, tf, htf, htfTrend: htf ? bias[htf] : null, checkWeights });
        const price = candles[candles.length - 1]?.close ?? a.lastClose;
        rows.push({
          symbol,
          tf,
          digits,
          price,
          trend: a.trend,
          setup: a.setup && {
            dir: a.setup.dir,
            grade: a.setup.grade,
            entry: a.setup.entry,
            rr: a.setup.rr,
            distance: Math.abs(price - a.setup.entry),
            tapped: a.setup.tapped,
          },
        });
      }
    }
    scanCache.set(key, { at: Date.now(), rows });
    res.json({ rows });
  } catch (err) {
    fail(res, 502, err);
  }
});

app.get('/api/journal', async (_req, res) => {
  try {
    const trades = await listTrades(provider);
    res.json({ trades, analytics: analyzeJournal(trades) });
  } catch (err) {
    fail(res, 500, err);
  }
});

app.post('/api/journal', async (req, res) => {
  const body = parseInput(schemas.createTradeBody, req.body);
  if (!body.ok) return fail(res, 400, body.error);
  try {
    res.json({ trade: await addTrade(provider, body.data) });
  } catch (err) {
    fail(res, 400, err);
  }
});

app.patch('/api/journal/:id', async (req, res) => {
  const params = parseInput(schemas.tradeIdParams, req.params);
  if (!params.ok) return fail(res, 400, params.error);
  const body = parseInput(schemas.patchTradeBody, req.body);
  if (!body.ok) return fail(res, 400, body.error);
  try {
    res.json({ trade: await updateTrade(params.data.id, body.data) });
  } catch (err) {
    fail(res, 404, err);
  }
});

app.delete('/api/journal/:id', async (req, res) => {
  const params = parseInput(schemas.tradeIdParams, req.params);
  if (!params.ok) return fail(res, 400, params.error);
  try {
    await deleteTrade(params.data.id);
    res.json({ ok: true });
  } catch (err) {
    fail(res, 404, err);
  }
});

// ---- Price/zone alerts & Web Push ------------------------------------------
app.get('/api/alerts', (_req, res) => {
  res.json({ alerts: listPriceAlerts() });
});

app.post('/api/alerts', async (req, res) => {
  const body = parseInput(schemas.createAlertBody, req.body);
  if (!body.ok) return fail(res, 400, body.error);
  try {
    const digits = await provider.getDigits(body.data.symbol);
    const alert = createPriceAlert({ ...body.data, digits });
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
    const alert = updatePriceAlert(params.data.id, body.data);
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
    deletePriceAlert(params.data.id);
    res.json({ ok: true });
  } catch (err) {
    fail(res, 404, err);
  }
});

app.get('/api/push/public-key', (_req, res) => {
  const { publicKey } = getVapidConfig();
  res.json({ publicKey, subscribedCount: countPushSubscriptions() });
});

app.post('/api/push/subscribe', (req, res) => {
  const body = parseInput(schemas.pushSubscribeBody, req.body);
  if (!body.ok) return fail(res, 400, body.error);
  savePushSubscription(body.data);
  res.json({ ok: true });
});

app.delete('/api/push/subscribe', (req, res) => {
  const body = parseInput(schemas.pushUnsubscribeBody, req.body);
  if (!body.ok) return fail(res, 400, body.error);
  deletePushSubscription(body.data.endpoint);
  res.json({ ok: true });
});

// ---- WebSocket -------------------------------------------------------------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  let current: Stream | undefined;
  let request = 0;

  const send = (msg: ServerMessage) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  ws.on('message', async (raw) => {
    let json: unknown;
    try {
      json = JSON.parse(String(raw));
    } catch {
      send({ type: 'error', message: 'Invalid WebSocket JSON payload' });
      return;
    }
    const parsed = parseInput(schemas.wsSubscribe, json);
    if (!parsed.ok) {
      send({ type: 'error', message: parsed.error });
      return;
    }
    const msg = parsed.data;

    const mine = ++request;
    hub.leave(ws, current);
    current = undefined;
    const stream = hub.getStream(msg.symbol, msg.tf);
    try {
      await stream.ready;
    } catch (err) {
      send({ type: 'error', message: (err as Error).message });
      return;
    }
    if (mine !== request || ws.readyState !== WebSocket.OPEN) return;
    current = stream;
    stream.clients.add(ws);
    send({
      type: 'snapshot',
      symbol: stream.symbol,
      tf: stream.tf,
      digits: stream.digits,
      source: provider.name,
      candles: stream.candles,
      analysis: stream.analysis,
      bias: stream.bias,
    });
  });

  ws.on('close', () => hub.leave(ws, current));
});

// ---- Telegram watch list + feed watchdog -----------------------------------
/** The provider normally delivers a candle about once a second, even when the market is closed. */
const FEED_LOST_MS = 90_000;
const FEED_CHECK_MS = 30_000;
let feedLost = false;
const bootAt = Date.now();
/** last time each watched stream delivered a candle, by `symbol:tf` */
const lastAlive = new Map<string, number>();

const watched = () => watchList.filter((w) => provider.symbols.includes(w.symbol));

/** Starts (or restarts, after a failed start) the stream behind a watch-list entry. */
function pinStream(symbol: string, tf: TF) {
  const key = `${symbol}:${tf}`;
  const existing = hub.streams.get(key);
  if (existing) {
    existing.pinned = true;
    return existing;
  }
  const s = hub.getStream(symbol, tf);
  s.pinned = true;
  s.ready.catch((err) => console.warn(`Alert watch ${symbol} ${tf} could not start: ${err.message}`));
  return s;
}

/** Without a browser open nobody sees a frozen price, so say it on Telegram. */
function checkFeeds() {
  const now = Date.now();
  const silent = watched()
    .map((w) => pinStream(w.symbol, w.tf))
    .filter((s) => {
      const key = `${s.symbol}:${s.tf}`;
      // A stream that failed to start is recreated each check, so its own clock restarts; keep the last good time here.
      if (s.started) lastAlive.set(key, s.lastCandleAt);
      return now - (lastAlive.get(key) ?? bootAt) > FEED_LOST_MS;
    });
  if (silent.length > 0 === feedLost) return;
  feedLost = !feedLost;
  const markets = (feedLost ? silent : watched()).map((s) => `${s.symbol} ${s.tf}`);
  console.warn(feedLost ? `Price feed lost for ${markets.join(', ')}` : 'Price feed recovered');
  notifyFeed(feedLost, markets, Math.round(FEED_LOST_MS / 1000));
}

server.listen(PORT, () => {
  console.log(`SMC desk server on http://localhost:${PORT}  (data: ${provider.name})`);
  for (const pair of listActiveAlertPairs()) {
    if (provider.symbols.includes(pair.symbol)) pinStream(pair.symbol, pair.tf);
  }
  if (telegramEnabled) {
    for (const w of watched()) pinStream(w.symbol, w.tf);
    setInterval(checkFeeds, FEED_CHECK_MS).unref();
    console.log(`Telegram alerts on for ${watchList.map((w) => `${w.symbol} ${w.tf}`).join(', ')}`);
  }
});

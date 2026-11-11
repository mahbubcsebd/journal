import 'dotenv/config';
import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { z } from 'zod';
import { notify, notifyFeed, telegramEnabled, watchList } from './alerts.js';
import { analyze } from './analysis/engine.js';
import { backtest } from './backtest.js';
import { addTrade, deleteTrade, listTrades, updateTrade } from './journal.js';
import { getEconomicNews } from './news.js';
import { createProvider } from './providers/index.js';
import { formatZodError, makeServerSchemas } from './schemas.js';
import type { Analysis, BacktestResult, Bias, Candle, ScanRow, ServerMessage, TF, Trend } from './types.js';
import { TF_SECONDS, TIMEFRAMES } from './types.js';

const PORT = Number(process.env.PORT ?? 4000);
const HISTORY = Number(process.env.HISTORY ?? 3000);
const HTF: Record<TF, TF | null> = { M1: 'M15', M5: 'H1', M15: 'H4', H1: 'H4', H4: 'D1', D1: null };

const provider = createProvider();

// ---- Multi-timeframe bias (cached) -----------------------------------------
const trendCache = new Map<string, { trend: Trend; at: number }>();

async function getTrend(symbol: string, tf: TF): Promise<Trend> {
  const key = `${symbol}:${tf}`;
  const ttl = Math.min(300, Math.max(20, TF_SECONDS[tf] / 2)) * 1000;
  const hit = trendCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.trend;
  try {
    const candles = await provider.getCandles(symbol, tf, 800);
    const trend = analyze(candles.slice(0, -1), { symbol, tf }).trend;
    trendCache.set(key, { trend, at: Date.now() });
    return trend;
  } catch {
    return hit?.trend ?? 'neutral';
  }
}

async function getBias(symbol: string): Promise<Bias> {
  const trends = await Promise.all(TIMEFRAMES.map((tf) => getTrend(symbol, tf)));
  return Object.fromEntries(TIMEFRAMES.map((tf, i) => [tf, trends[i]])) as Bias;
}

// ---- One stream per symbol + timeframe -------------------------------------
class Stream {
  candles: Candle[] = [];
  analysis!: Analysis;
  bias!: Bias;
  digits = 2;
  clients = new Set<WebSocket>();
  /** kept alive without clients (Telegram watch list) */
  pinned = false;
  /** wall-clock time of the last candle from the provider (feed watchdog) */
  lastCandleAt = Date.now();
  /** history loaded and live subscription running */
  started = false;
  ready: Promise<void>;
  private unsub?: () => void;

  constructor(
    readonly symbol: string,
    readonly tf: TF,
  ) {
    this.ready = this.start();
  }

  private async start() {
    this.candles = await provider.getCandles(this.symbol, this.tf, HISTORY);
    this.lastCandleAt = Date.now();
    this.digits = await provider.getDigits(this.symbol);
    await this.recompute();
    this.unsub = provider.subscribe(this.symbol, this.tf, (c) => this.onCandle(c));
    this.started = true;
  }

  /** Structure is read from closed candles only, so marks never repaint. */
  private async recompute() {
    this.bias = await getBias(this.symbol);
    const htf = HTF[this.tf];
    const prev = this.analysis;
    const closed = this.candles.slice(0, -1);
    this.analysis = analyze(closed, {
      symbol: this.symbol,
      tf: this.tf,
      htf,
      htfTrend: htf ? this.bias[htf] : null,
    });
    notify(prev, this.analysis, this.digits, closed);
  }

  private onCandle(k: Candle) {
    this.lastCandleAt = Date.now();
    const last = this.candles[this.candles.length - 1];
    if (last && k.time < last.time) return;
    if (last && k.time === last.time) {
      this.candles[this.candles.length - 1] = k;
      this.broadcast({ type: 'tick', symbol: this.symbol, tf: this.tf, candle: k });
      return;
    }
    this.candles.push(k);
    if (this.candles.length > HISTORY + 500) this.candles.splice(0, 500);
    this.broadcast({ type: 'tick', symbol: this.symbol, tf: this.tf, candle: k });
    void this.recompute().then(() =>
      this.broadcast({ type: 'analysis', symbol: this.symbol, tf: this.tf, analysis: this.analysis, bias: this.bias }),
    );
  }

  broadcast(msg: ServerMessage) {
    if (!this.clients.size) return;
    const data = JSON.stringify(msg);
    for (const ws of this.clients) if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }

  stop() {
    this.unsub?.();
  }
}

const streams = new Map<string, Stream>();

function getStream(symbol: string, tf: TF) {
  const key = `${symbol}:${tf}`;
  let s = streams.get(key);
  if (!s) {
    s = new Stream(symbol, tf);
    streams.set(key, s);
    s.ready.catch(() => streams.delete(key));
  }
  return s;
}

function leave(ws: WebSocket, stream: Stream | undefined) {
  if (!stream) return;
  stream.clients.delete(ws);
  if (stream.clients.size === 0 && !stream.pinned) {
    stream.stop();
    streams.delete(`${stream.symbol}:${stream.tf}`);
  }
}

// ---- HTTP ------------------------------------------------------------------
const app = express();
app.use(cors());
app.use(express.json({ limit: '100kb' }));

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

app.get('/api/news', async (req, res) => {
  const q = parseInput(schemas.newsQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  try {
    res.json(await getEconomicNews(q.data.symbol));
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
    const all = await provider.getCandles(symbol, tf, HISTORY);
    if (until !== undefined) {
      return res.json({ analysis: analyze(all.filter((c) => c.time <= until), { symbol, tf }) });
    }
    const bias = await getBias(symbol);
    const htf = HTF[tf];
    res.json({ analysis: analyze(all.slice(0, -1), { symbol, tf, htf, htfTrend: htf ? bias[htf] : null }), bias });
  } catch (err) {
    fail(res, 502, err);
  }
});

const backtestCache = new Map<string, { at: number; result: BacktestResult }>();

app.get('/api/backtest', async (req, res) => {
  const q = parseInput(schemas.backtestQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { symbol, tf } = q.data;
  try {
    const candles = (await provider.getCandles(symbol, tf, HISTORY)).slice(0, -1);
    const key = `${symbol}:${tf}:${candles[candles.length - 1]?.time}`;
    let hit = backtestCache.get(key);
    if (!hit) {
      hit = { at: Date.now(), result: await backtest(candles, symbol, tf, await provider.getDigits(symbol)) };
      backtestCache.set(key, hit);
      if (backtestCache.size > 40) backtestCache.delete(backtestCache.keys().next().value!);
    }
    res.json(hit.result);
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
      const bias = await getBias(symbol);
      const digits = await provider.getDigits(symbol);
      for (const tf of tfs) {
        const candles = await provider.getCandles(symbol, tf, 800);
        const htf = HTF[tf];
        const a = analyze(candles.slice(0, -1), { symbol, tf, htf, htfTrend: htf ? bias[htf] : null });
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
    res.json({ trades: await listTrades(provider) });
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
    leave(ws, current);
    current = undefined;
    const stream = getStream(msg.symbol, msg.tf);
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

  ws.on('close', () => leave(ws, current));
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
  const existing = streams.get(key);
  if (existing) {
    existing.pinned = true;
    return existing;
  }
  const s = getStream(symbol, tf);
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
  if (telegramEnabled) {
    for (const w of watched()) pinStream(w.symbol, w.tf);
    setInterval(checkFeeds, FEED_CHECK_MS).unref();
    console.log(`Telegram alerts on for ${watchList.map((w) => `${w.symbol} ${w.tf}`).join(', ')}`);
  }
});

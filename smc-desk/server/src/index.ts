import 'dotenv/config';
import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { z } from 'zod';
import { ACCESS_KEY, accessWarnings, corsOptions, originAllowed, requireAccessKey, wsAuthorized, wsTokenUser } from './access.js';
import { londonBreakout, nyBreakout } from './breakout.js';
import { silverBullet } from './analysis/silverBullet.js';
import { forwardLondon, forwardSwing, LONDON_FORWARD_SINCE, SWING_FORWARD_SINCE } from './forwardPaper.js';
import { notifyFeed, telegramEnabled, watchList } from './alerts.js';
import { analyze } from './analysis/engine.js';
import { getBacktestRun, getDb, loadCheckWeights, saveBacktestRun, saveCheckWeights } from './db.js';
import { addTrade, deleteTrade, listTrades, updateTrade } from './journal.js';
import { analyzeJournal } from './journalAnalytics.js';
import { getEconomicNews } from './news.js';
import { riskGuardHandler } from './riskGuard.js';
import { strengthHandler } from './strength.js';
import { listActiveAlertPairs } from './priceAlerts.js';
import { registerAlertRoutes } from './routesAlerts.js';
import { registerChatRoutes } from './routesChat.js';
import { registerExplainRoutes } from './routesExplain.js';
import { registerReactionRoutes } from './routesReaction.js';
import { createProvider } from './providers/index.js';
import { calculatePositionSize } from './risk.js';
import { formatZodError, makeServerSchemas } from './schemas.js';
import { HISTORY, HTF, MarketHub, type Stream, syncCandles } from './stream.js';
import { datBacktest } from './datBacktest.js';
import { ALIGN_MID_TF, ALIGN_TF, smcConfirmBacktest } from './smcConfirmBacktest.js';
import type { DatBacktestResult, ScanRow, ServerMessage, TF } from './types.js';
import { DISPLAY_HTF, TIMEFRAMES } from './types.js';
import { attachUser, isOwner, OWNER, OWNER_USER_ID, setSocketUser, userOf } from './users.js';
import { backtestWithWalkForward } from './walkForward.js';

const PORT = Number(process.env.PORT ?? 4000);
const provider = createProvider();
const hub = new MarketHub(provider);

// ---- HTTP ------------------------------------------------------------------
const app = express();
app.use(cors(corsOptions()));
app.use(requireAccessKey);
app.use(attachUser);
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
app.get('/api/strength', strengthHandler(provider));

app.get('/api/account', async (req, res) => {
  // Balance and deals belong to the owner's MT5 account.
  if (!isOwner(userOf(res))) return fail(res, 403, 'The MT5 account is only visible to the desk owner.');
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

app.get('/api/spread', async (req, res) => {
  const q = parseInput(schemas.newsQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  try {
    const info = await provider.getSymbolInfo(q.data.symbol, true);
    // 0 or missing means "unknown" (old bridge, or no tick).
    res.json({ spread: info.spread || null });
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
    const [all, peerCandles] = await Promise.all([
      syncCandles(provider, symbol, tf, HISTORY),
      hub.getPeerCandles(symbol, tf, HISTORY),
    ]);
    if (until !== undefined) {
      return res.json({
        analysis: analyze(all.filter((c) => c.time <= until), {
          symbol,
          tf,
          peerCandles: peerCandles?.filter((c) => c.time <= until),
        }),
      });
    }
    const bias = await hub.getBias(symbol);
    const htf = DISPLAY_HTF[tf]; // user-facing "one step up" (matches the split pane); backtests use structural HTF.
    const checkWeights = loadCheckWeights(symbol, tf) ?? undefined;
    res.json({ analysis: analyze(all.slice(0, -1), { symbol, tf, htf, htfTrend: htf ? bias[htf] : null, peerCandles, checkWeights }), bias });
  } catch (err) {
    fail(res, 502, err);
  }
});

app.get('/api/backtest', async (req, res) => {
  const q = parseInput(schemas.backtestQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { symbol, tf, spread = 0, commissionR = 0, partialTp = false, breakEven = false, killzone = false, sniperOnly = false } = q.data;
  const config = { spread, commissionR, partialTp, breakEven, killzone, sniperOnly };
  try {
    const htf = HTF[tf];
    const [rawCandles, rawHtf, peerCandles] = await Promise.all([
      syncCandles(provider, symbol, tf, HISTORY),
      htf ? syncCandles(provider, symbol, htf, HISTORY) : Promise.resolve(undefined),
      hub.getPeerCandles(symbol, tf, HISTORY),
    ]);
    const candles = rawCandles.slice(0, -1);
    const htfCandles = rawHtf?.slice(0, -1);
    const lastLtf = candles[candles.length - 1]?.time ?? 0;
    const lastHtf = htfCandles?.[htfCandles.length - 1]?.time ?? 0;
    const lastPeer = peerCandles?.[peerCandles.length - 1]?.time ?? 0;
    const key = `v5:${symbol}:${tf}:${lastLtf}:${lastHtf}:${lastPeer}:sp=${spread}:cm=${commissionR}:ptp=${partialTp}:be=${breakEven}:kz=${killzone}:snp=${sniperOnly}`;
    let result = getBacktestRun(key);
    if (!result) {
      result = await backtestWithWalkForward(candles, symbol, tf, await provider.getDigits(symbol), { config, htfCandles, peerCandles });
      saveBacktestRun(key, result);
    }
    if (result.stats.trades >= 10) saveCheckWeights(symbol, tf, result.weights);
    res.json(result);
  } catch (err) {
    fail(res, 502, err);
  }
});

/** D.A.T checklist backtest; results cached per data snapshot and settings. */
const datRuns = new Map<string, DatBacktestResult>();
const DAT_CACHE_MAX = 20;

app.get('/api/backtest/dat', async (req, res) => {
  const q = parseInput(schemas.backtestQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { symbol, tf, spread = 0, commissionR = 0, partialTp = false, breakEven = false, killzone = false } = q.data;
  const config = { spread, commissionR, partialTp, breakEven, killzone };
  try {
    const htf = HTF[tf];
    const [rawCandles, rawHtf, rawMid] = await Promise.all([
      syncCandles(provider, symbol, tf, HISTORY),
      htf ? syncCandles(provider, symbol, htf, HISTORY) : Promise.resolve(undefined),
      tf === ALIGN_TF ? syncCandles(provider, symbol, ALIGN_MID_TF, HISTORY) : Promise.resolve(undefined),
    ]);
    const candles = rawCandles.slice(0, -1);
    const htfCandles = rawHtf?.slice(0, -1);
    const midCandles = rawMid?.slice(0, -1);
    const key = `${symbol}:${tf}:${candles.at(-1)?.time ?? 0}:${htfCandles?.at(-1)?.time ?? 0}:${midCandles?.at(-1)?.time ?? 0}:${spread}:${commissionR}:${partialTp}:${breakEven}:${killzone}`;
    let result = datRuns.get(key);
    if (!result) {
      const [dat, smc] = await Promise.all([
        datBacktest(candles, symbol, tf, await provider.getDigits(symbol), { config, htfCandles }),
        smcConfirmBacktest(candles, symbol, tf, { config, htfCandles, midCandles }),
      ]);
      result = { ...dat, ...smc, breakout: londonBreakout(candles, tf, { config }), nyBreakout: nyBreakout(candles, tf, { config }), silverBullet: silverBullet(candles, tf, { config }) };
      if (datRuns.size >= DAT_CACHE_MAX) datRuns.delete(datRuns.keys().next().value!);
      datRuns.set(key, result);
    }
    res.json(result);
  } catch (err) {
    fail(res, 502, err);
  }
});

// Forward paper performance of the London breakout (the one proven edge) since go-live.
app.get('/api/forward', async (req, res) => {
  const q = parseInput(schemas.forwardQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { symbol, tf, since, spread, commissionR } = q.data;
  try {
    res.json(await forwardLondon(provider, symbol, tf, since ?? LONDON_FORWARD_SINCE, { spread, commissionR }));
  } catch (err) {
    fail(res, 502, err);
  }
});

// Forward paper of the XAUUSD swing Donchian breakout (research edge — paper only, never a live signal).
app.get('/api/forward/swing', async (req, res) => {
  const q = parseInput(schemas.swingForwardQuery, req.query);
  if (!q.ok) return fail(res, 400, q.error);
  const { symbol, tf, lookback, targetR, stopMode, since, spread, commissionR } = q.data;
  try {
    res.json(await forwardSwing(provider, symbol, tf, since ?? SWING_FORWARD_SINCE, { lookback, targetR, stopMode, spread, commissionR }));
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
        const htf = DISPLAY_HTF[tf]; // live scanner: match the user-facing higher timeframe used on the chart brief.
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
    const trades = await listTrades(provider, getDb(), userOf(res));
    res.json({ trades, analytics: analyzeJournal(trades) });
  } catch (err) {
    fail(res, 500, err);
  }
});

app.post('/api/journal', async (req, res) => {
  const body = parseInput(schemas.createTradeBody, req.body);
  if (!body.ok) return fail(res, 400, body.error);
  try {
    res.json({ trade: await addTrade(provider, body.data, getDb(), userOf(res)) });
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
    res.json({ trade: await updateTrade(params.data.id, body.data, getDb(), userOf(res)) });
  } catch (err) {
    fail(res, 404, err);
  }
});

app.delete('/api/journal/:id', async (req, res) => {
  const params = parseInput(schemas.tradeIdParams, req.params);
  if (!params.ok) return fail(res, 400, params.error);
  try {
    await deleteTrade(params.data.id, getDb(), userOf(res));
    res.json({ ok: true });
  } catch (err) {
    fail(res, 404, err);
  }
});

// ---- Price/zone alerts & Web Push ------------------------------------------
registerAlertRoutes({ app, provider, schemas, pinStream: (sym, tf) => pinStream(sym, tf) });
registerExplainRoutes({ app, provider, hub, schemas });
registerReactionRoutes({ app, provider, hub, schemas });
registerChatRoutes({ app, symbols: provider.symbols, port: PORT });

// ---- Price/zone alerts & Web Push ------------------------------------------
registerAlertRoutes({ app, provider, schemas, pinStream: (sym, tf) => pinStream(sym, tf) });

// ---- WebSocket -------------------------------------------------------------
const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: ({ origin, req }: { origin: string; req: http.IncomingMessage }) => originAllowed(origin) && wsAuthorized(req),
});

wss.on('connection', (ws, req) => {
  // Journal users connect with a signed token (sub = their id); key/localhost clients are the owner.
  setSocketUser(ws, wsTokenUser(req) ?? OWNER);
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
      reaction: stream.reaction,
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
  console.log(ACCESS_KEY ? 'Access key required for API and WebSocket.' : 'No ACCESS_KEY set: API is open (fine on localhost only).');
  for (const w of accessWarnings()) console.warn(w);
  if (process.env.WS_TOKEN_SECRET && !OWNER_USER_ID) {
    console.warn('OWNER_USER_ID is not set: your own Journal login is treated as a separate user (no MT5 account or MT5 trades).');
  }
  for (const pair of listActiveAlertPairs()) {
    if (provider.symbols.includes(pair.symbol)) pinStream(pair.symbol, pair.tf);
  }
  if (telegramEnabled) {
    for (const w of watched()) pinStream(w.symbol, w.tf);
    setInterval(checkFeeds, FEED_CHECK_MS).unref();
    console.log(`Telegram alerts on for ${watchList.map((w) => `${w.symbol} ${w.tf}`).join(', ')}`);
  }
});

import { WebSocket } from 'ws';
import { notify } from './alerts.js';
import { analyze } from './analysis/engine.js';
import { smtPeerFor } from './analysis/smt.js';
import { loadCandles, loadCheckWeights, mergeCandles, saveCandles } from './db.js';
import { buildBrief } from './reaction/live.js';
import { cachedReactionModel, ensureReactionModel, isStale, type ReactionInputs } from './reaction/service.js';
import { checkAndDispatchAlerts } from './priceAlerts.js';
import { socketUser } from './users.js';
import type { Provider } from './providers/index.js';
import type { Analysis, Bias, Candle, ReactionBrief, ServerMessage, TF, Trend } from './types.js';
import { DISPLAY_HTF, HTF, TF_SECONDS, TIMEFRAMES } from './types.js';

export const HISTORY = Number(process.env.HISTORY ?? 3000);
export { HTF };

export async function syncCandles(
  provider: Provider,
  symbol: string,
  tf: TF,
  limit = HISTORY,
): Promise<Candle[]> {
  const cached = loadCandles(symbol, tf, limit);
  const fresh = await provider.getCandles(symbol, tf, limit);
  // Random mock candles must never overwrite the cached real history.
  if (provider.name !== 'mock' && fresh.length > 1) saveCandles(symbol, tf, fresh.slice(0, -1));
  return mergeCandles(cached, fresh, limit);
}

/** Closed candles for a market and its higher timeframe, the inputs of the zone-reaction study. */
export async function loadReactionInputs(provider: Provider, symbol: string, tf: TF): Promise<ReactionInputs> {
  const htf = HTF[tf];
  const [own, higher] = await Promise.all([
    syncCandles(provider, symbol, tf, HISTORY),
    htf ? syncCandles(provider, symbol, htf, HISTORY) : Promise.resolve(undefined),
  ]);
  return { candles: own.slice(0, -1), htfCandles: higher?.slice(0, -1) };
}

export class MarketHub {
  readonly streams = new Map<string, Stream>();
  private readonly trendCache = new Map<string, { trend: Trend; at: number }>();
  private readonly peerCache = new Map<string, { candles: Candle[]; at: number }>();
  private readonly peerPending = new Map<string, Promise<Candle[] | undefined>>();

  constructor(private readonly provider: Provider) {}

  /** Cached closed candles for SMT correlated peer symbols (DXY, GBPUSD, EURUSD). */
  async getPeerCandles(symbol: string, tf: TF, limit = 500): Promise<Candle[] | undefined> {
    const spec = smtPeerFor(symbol);
    if (!spec) return undefined;
    const key = `${spec.peer}:${tf}:${limit}`;
    const ttl = Math.min(60_000, Math.max(15_000, (TF_SECONDS[tf] * 1000) / 4));
    const hit = this.peerCache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.candles;

    const inflight = this.peerPending.get(key);
    if (inflight) return inflight;

    const promise = syncCandles(this.provider, spec.peer, tf, limit)
      .then((all) => {
        const closed = all.slice(0, -1);
        this.peerCache.set(key, { candles: closed, at: Date.now() });
        return closed;
      })
      .catch(() => undefined)
      .finally(() => this.peerPending.delete(key));
    this.peerPending.set(key, promise);
    return promise;
  }

  async getTrend(symbol: string, tf: TF): Promise<Trend> {
    const key = `${symbol}:${tf}`;
    const ttl = Math.min(300, Math.max(20, TF_SECONDS[tf] / 2)) * 1000;
    const hit = this.trendCache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.trend;
    try {
      const candles = await this.provider.getCandles(symbol, tf, 800);
      const trend = analyze(candles.slice(0, -1), { symbol, tf }).trend;
      this.trendCache.set(key, { trend, at: Date.now() });
      return trend;
    } catch {
      return hit?.trend ?? 'neutral';
    }
  }

  async getBias(symbol: string): Promise<Bias> {
    const trends = await Promise.all(TIMEFRAMES.map((tf) => this.getTrend(symbol, tf)));
    return Object.fromEntries(TIMEFRAMES.map((tf, i) => [tf, trends[i]])) as Bias;
  }

  getStream(symbol: string, tf: TF): Stream {
    const key = `${symbol}:${tf}`;
    let s = this.streams.get(key);
    if (!s) {
      s = new Stream(
        this.provider,
        (sym) => this.getBias(sym),
        (sym, timeframe) => this.getPeerCandles(sym, timeframe),
        symbol,
        tf,
      );
      this.streams.set(key, s);
      s.ready.catch(() => this.streams.delete(key));
    }
    return s;
  }

  leave(ws: WebSocket, stream: Stream | undefined): void {
    if (!stream) return;
    stream.clients.delete(ws);
    if (stream.clients.size === 0 && !stream.pinned) {
      stream.stop();
      this.streams.delete(`${stream.symbol}:${stream.tf}`);
    }
  }
}

export class Stream {
  candles: Candle[] = [];
  analysis!: Analysis;
  bias!: Bias;
  /** zone reaction odds around price; null until the study for this market has been built */
  reaction: ReactionBrief | null = null;
  private reactionBuilding = false;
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
    private readonly provider: Provider,
    private readonly readBias: (symbol: string) => Promise<Bias>,
    private readonly readPeer: (symbol: string, tf: TF) => Promise<Candle[] | undefined>,
    readonly symbol: string,
    readonly tf: TF,
  ) {
    this.ready = this.start();
  }

  private async start() {
    this.candles = await syncCandles(this.provider, this.symbol, this.tf, HISTORY);
    this.lastCandleAt = Date.now();
    this.digits = await this.provider.getDigits(this.symbol);
    await this.recompute();
    this.unsub = this.provider.subscribe(this.symbol, this.tf, (c) => this.onCandle(c));
    this.started = true;
  }

  /** Structure is read from closed candles only, so marks never repaint. */
  private async recompute() {
    const [bias, peerCandles] = await Promise.all([
      this.readBias(this.symbol),
      this.readPeer(this.symbol, this.tf),
    ]);
    this.bias = bias;
    const htf = DISPLAY_HTF[this.tf]; // live brief: user-facing higher timeframe (matches the split pane).
    const prev = this.analysis;
    const closed = this.candles.slice(0, -1);
    this.analysis = analyze(closed, {
      symbol: this.symbol,
      tf: this.tf,
      htf,
      htfTrend: htf ? this.bias[htf] : null,
      peerCandles,
      checkWeights: loadCheckWeights(this.symbol, this.tf) ?? undefined,
    });
    notify(prev, this.analysis, this.digits, closed);
    this.refreshReaction(closed);
  }

  /** Score zones with the cached model; build or rebuild the model in the background when needed. */
  private refreshReaction(closed: Candle[]) {
    const model = cachedReactionModel(this.symbol, this.tf);
    this.reaction = model ? buildBrief(this.analysis, model, closed) : null;
    const latest = closed[closed.length - 1]?.time ?? 0;
    if (model && !isStale(model, latest)) return;
    if (this.reactionBuilding || closed.length === 0) return;
    this.reactionBuilding = true;
    ensureReactionModel(this.symbol, this.tf, latest, () => loadReactionInputs(this.provider, this.symbol, this.tf))
      .then(() => {
        this.reactionBuilding = false;
        this.refreshReaction(this.candles.slice(0, -1));
        this.broadcast({ type: 'analysis', symbol: this.symbol, tf: this.tf, analysis: this.analysis, bias: this.bias, reaction: this.reaction });
      })
      .catch((err: unknown) => {
        this.reactionBuilding = false;
        console.warn(`Reaction model ${this.symbol} ${this.tf} failed: ${err instanceof Error ? err.message : String(err)}`);
      });
  }

  private evalAlerts(k: Candle) {
    const fired = checkAndDispatchAlerts(this.symbol, this.tf, k, this.analysis);
    for (const ev of fired) {
      this.broadcast({ type: 'alert', alert: ev.alert, message: ev.message }, ev.user);
    }
  }

  private onCandle(k: Candle) {
    this.lastCandleAt = Date.now();
    const last = this.candles[this.candles.length - 1];
    if (last && k.time < last.time) return;
    if (last && k.time === last.time) {
      this.candles[this.candles.length - 1] = k;
      this.broadcast({ type: 'tick', symbol: this.symbol, tf: this.tf, candle: k });
      this.evalAlerts(k);
      return;
    }
    if (last && this.provider.name !== 'mock') saveCandles(this.symbol, this.tf, [last]);
    this.candles.push(k);
    if (this.candles.length > HISTORY + 500) this.candles.splice(0, 500);
    this.broadcast({ type: 'tick', symbol: this.symbol, tf: this.tf, candle: k });
    void this.recompute().then(() => {
      this.broadcast({ type: 'analysis', symbol: this.symbol, tf: this.tf, analysis: this.analysis, bias: this.bias, reaction: this.reaction });
      this.evalAlerts(k);
    });
  }

  /** Sends to every client on this stream, or only to one user's sockets when `onlyUser` is set. */
  broadcast(msg: ServerMessage, onlyUser?: string) {
    if (!this.clients.size) return;
    const data = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (onlyUser !== undefined && socketUser(ws) !== onlyUser) continue;
      ws.send(data);
    }
  }

  stop() {
    this.unsub?.();
  }
}

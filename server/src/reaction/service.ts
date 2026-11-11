import { loadReactionModel, saveReactionModel } from '../db.js';
import type { Candle, ReactionModel, TF } from '../types.js';
import { fitModel } from './model.js';
import { MODEL_VERSION, REACTION_RULES as R } from './rules.js';
import { replayTouches } from './touches.js';
import { validateModel } from './validate.js';

export interface ReactionInputs {
  /** closed candles only */
  candles: Candle[];
  htfCandles?: Candle[];
}

const memory = new Map<string, ReactionModel>();
const pending = new Map<string, Promise<ReactionModel>>();
const keyOf = (symbol: string, tf: TF) => `${symbol}:${tf}`;

/** A model is stale when its version is old or its newest candle is over a day behind. */
export function isStale(model: ReactionModel, latestTime: number): boolean {
  return model.version !== MODEL_VERSION || latestTime - model.to > R.staleSec;
}

/** Newest saved model for this market, from memory or the database; null when none. */
export function cachedReactionModel(symbol: string, tf: TF): ReactionModel | null {
  const key = keyOf(symbol, tf);
  const hit = memory.get(key) ?? loadReactionModel(symbol, tf);
  if (!hit || hit.version !== MODEL_VERSION) return null;
  memory.set(key, hit);
  return hit;
}

export async function buildReactionModel(symbol: string, tf: TF, inputs: ReactionInputs): Promise<ReactionModel> {
  const { candles } = inputs;
  const touches = await replayTouches(candles, symbol, tf, { htfCandles: inputs.htfCandles });
  const fitted = fitModel(touches, {
    symbol,
    tf,
    from: candles[0]?.time ?? 0,
    to: candles[candles.length - 1]?.time ?? 0,
    version: MODEL_VERSION,
    builtAt: Math.floor(Date.now() / 1000),
  });
  return { ...fitted, validation: validateModel(touches, tf, symbol) };
}

/**
 * Return the cached model, rebuilding it first when it is missing or stale.
 * Concurrent callers for one market share a single build.
 */
export async function ensureReactionModel(
  symbol: string,
  tf: TF,
  latestTime: number,
  load: () => Promise<ReactionInputs>,
): Promise<ReactionModel> {
  const cached = cachedReactionModel(symbol, tf);
  if (cached && !isStale(cached, latestTime)) return cached;
  const key = keyOf(symbol, tf);
  const running = pending.get(key);
  if (running) return running;

  const job = (async () => {
    const model = await buildReactionModel(symbol, tf, await load());
    saveReactionModel(model);
    memory.set(key, model);
    return model;
  })().finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

/** Test hook: forget in-memory models. */
export function clearReactionMemory(): void {
  memory.clear();
}

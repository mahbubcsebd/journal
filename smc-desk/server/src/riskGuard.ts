import type { RequestHandler } from 'express';
import { getDb } from './db.js';
import { listTrades } from './journal.js';
import { isOwner, userOf } from './users.js';
import type { Provider } from './providers/index.js';
import { formatZodError, riskGuardQuerySchema } from './schemas.js';
import type { AccountSnapshot, JournalTrade, RiskGuardStatus } from './types.js';

export interface RiskGuardInput {
  trades: readonly JournalTrade[];
  dayStartSec: number;
  maxTrades: number;
  maxLossR: number;
  balance: number;
  riskPct: number;
  account?: AccountSnapshot | null;
  /** losses in a row that start a cooldown; 0 = off */
  cooldownLosses?: number;
  cooldownMin?: number;
  nowSec?: number;
}

const FINISHED = new Set<JournalTrade['status']>(['won', 'lost', 'closed']);

/** Losses in a row among finished trades, newest first, and when the last one closed. */
export function lossStreak(trades: readonly JournalTrade[]): { streak: number; lastClosedAt: number | null } {
  const done = trades
    .filter((t) => FINISHED.has(t.status) && t.closedAt !== undefined)
    .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
  let streak = 0;
  for (const t of done) {
    const result = t.resultR ?? t.pnlUsd ?? 0;
    if (!(result < 0)) break;
    streak += 1;
  }
  return { streak, lastClosedAt: done[0]?.closedAt ?? null };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Default UTC midnight timestamp (unix seconds) when client dayStartSec is omitted. */
export function utcDayStartSec(nowSec = Math.floor(Date.now() / 1000)): number {
  return Math.floor(nowSec / 86_400) * 86_400;
}

function resolveTradeR(trade: JournalTrade, riskMoneyUsd: number): number {
  if (trade.resultR !== undefined && Number.isFinite(trade.resultR)) return trade.resultR;
  if (trade.pnlUsd !== undefined && Number.isFinite(trade.pnlUsd) && riskMoneyUsd > 0) {
    return trade.pnlUsd / riskMoneyUsd;
  }
  return 0;
}

/**
 * Pure daily risk guard evaluator.
 * Combines today's manual paper trades, synced MT5 closed trades, and negative open drawdown.
 */
export function evaluateRiskGuard(input: RiskGuardInput): RiskGuardStatus {
  const { trades, dayStartSec, maxTrades, maxLossR, balance, riskPct, account, cooldownLosses = 0, cooldownMin = 0 } = input;
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const acct = account?.account ?? null;
  const safeBalance =
    Number.isFinite(balance) && balance > 0
      ? balance
      : acct && Number.isFinite(acct.balance) && acct.balance > 0
        ? acct.balance
        : 0;
  const riskMoneyUsd = safeBalance > 0 && Number.isFinite(riskPct) && riskPct > 0 ? round2((safeBalance * riskPct) / 100) : 0;

  let tradesToday = 0;
  let netR = 0;
  let netUsd = 0;

  for (const t of trades) {
    if (t.status === 'cancelled') continue;
    if (t.createdAt >= dayStartSec) tradesToday += 1;

    const realizedAt = t.closedAt ?? t.createdAt;
    if (t.status === 'pending' || t.status === 'open' || realizedAt < dayStartSec) continue;

    netR += resolveTradeR(t, riskMoneyUsd);
    if (t.pnlUsd !== undefined && Number.isFinite(t.pnlUsd)) netUsd += t.pnlUsd;
  }

  const lostR = round2(Math.max(0, -netR));
  const openPositions = account?.positions.length ?? 0;
  const floatingUsd = round2(account?.positions.reduce((sum, p) => sum + p.profit + p.swap, 0) ?? 0);
  const negativeFloatingR = floatingUsd < 0 && riskMoneyUsd > 0 ? floatingUsd / riskMoneyUsd : 0;
  // Floating profit never masks closed daily losses, while live negative drawdown counts toward effective loss.
  const effectiveLostR = round2(Math.max(lostR, -(netR + negativeFloatingR)));

  const tradesLimitHit = maxTrades > 0 && tradesToday >= maxTrades;
  const lossLimitHit = maxLossR > 0 && effectiveLostR >= maxLossR;
  const { streak, lastClosedAt } = lossStreak(trades);
  const cooldownEnd = lastClosedAt !== null && cooldownLosses > 0 && streak >= cooldownLosses ? lastClosedAt + cooldownMin * 60 : null;
  const cooldownUntil = cooldownEnd !== null && cooldownEnd > nowSec ? cooldownEnd : null;
  const cooldownHit = cooldownUntil !== null;

  return {
    dayStartSec,
    tradesToday,
    maxTrades,
    netR: round2(netR),
    lostR,
    netUsd: round2(netUsd),
    floatingUsd,
    effectiveLostR,
    maxLossR,
    openPositions,
    riskMoneyUsd,
    tradesLimitHit,
    lossLimitHit,
    lossStreak: streak,
    cooldownUntil,
    cooldownHit,
    anyLimitHit: tradesLimitHit || lossLimitHit || cooldownHit,
  };
}

/** Express handler for GET /api/risk-guard. */
export function riskGuardHandler(provider: Provider): RequestHandler {
  return async (req, res) => {
    const parsed = riskGuardQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const { dayStartSec = utcDayStartSec(), maxTrades, maxLossR, balance, riskPct, cooldownLosses, cooldownMin } = parsed.data;
    const user = userOf(res);
    try {
      const [trades, account] = await Promise.all([
        listTrades(provider, getDb(), user),
        // Account data is the owner's MT5 account; other users are guarded on their own journal only.
        isOwner(user) ? provider.getAccountSnapshot(14).catch(() => null) : Promise.resolve(null),
      ]);
      res.json(
        evaluateRiskGuard({
          trades,
          dayStartSec,
          maxTrades,
          maxLossR,
          balance,
          riskPct,
          account,
          cooldownLosses,
          cooldownMin,
        }),
      );
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  };
}

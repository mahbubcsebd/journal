import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { sendAlertMessage } from './alerts.js';
import { getDb } from './db.js';
import { broadcastWebPush } from './push.js';
import type { AlertCondition, Analysis, Candle, PriceAlert, TF } from './types.js';
import { isOwner, OWNER } from './users.js';

interface AlertRow {
  id: string;
  symbol: string;
  tf: string;
  condition: string;
  target_price: number | null;
  digits: number;
  note: string;
  active: number;
  created_at: number;
  triggered_at: number | null;
  last_message: string | null;
  user_id?: string;
}

function rowToAlert(r: AlertRow): PriceAlert {
  return {
    id: r.id,
    symbol: r.symbol,
    tf: r.tf as TF,
    condition: r.condition as AlertCondition,
    targetPrice: r.target_price !== null ? Number(r.target_price) : null,
    digits: Number(r.digits),
    note: r.note,
    active: Boolean(r.active),
    createdAt: Number(r.created_at),
    triggeredAt: r.triggered_at !== null ? Number(r.triggered_at) : null,
    ...(r.last_message ? { lastMessage: r.last_message } : {}),
  };
}

/** Pure check whether `candle` and current `analysis` satisfy a price or zone entry alert. */
export function evaluateAlert(alert: PriceAlert, candle: Candle, analysis?: Analysis): string | null {
  if (!alert.active) return null;
  const f = (v: number) => v.toFixed(alert.digits);
  const tag = `${alert.symbol} ${alert.tf}`;
  const suffix = alert.note ? ` — ${alert.note}` : '';

  if (alert.condition === 'above' && alert.targetPrice !== null) {
    if (candle.high >= alert.targetPrice) {
      return `${tag}: price rose to ${f(alert.targetPrice)} (now ${f(candle.close)})${suffix}`;
    }
    return null;
  }

  if (alert.condition === 'below' && alert.targetPrice !== null) {
    if (candle.low <= alert.targetPrice) {
      return `${tag}: price dropped to ${f(alert.targetPrice)} (now ${f(candle.close)})${suffix}`;
    }
    return null;
  }

  if (alert.condition === 'zone_ob' && analysis) {
    const matches = analysis.orderBlocks
      .filter((ob) => !ob.mitigated && candle.low <= ob.top && candle.high >= ob.bottom)
      .sort((a, b) => b.score - a.score);
    const hit = matches[0];
    if (hit) {
      const side = hit.dir === 'bull' ? 'bullish' : 'bearish';
      return `${tag}: price entered ${side} OB (${f(hit.bottom)} – ${f(hit.top)}, score ${hit.score}/5)${suffix}`;
    }
    return null;
  }

  if (alert.condition === 'zone_fvg' && analysis) {
    const hit = analysis.fvgs.find((g) => !g.mitigated && candle.low <= g.top && candle.high >= g.bottom);
    if (hit) {
      const side = hit.dir === 'bull' ? 'bullish' : 'bearish';
      return `${tag}: price entered ${side} FVG (${f(hit.bottom)} – ${f(hit.top)})${suffix}`;
    }
    return null;
  }

  return null;
}

export function listPriceAlerts(db = getDb(), user: string = OWNER): PriceAlert[] {
  const rows = db
    .prepare('SELECT * FROM price_alerts WHERE user_id = ? ORDER BY active DESC, created_at DESC')
    .all(user) as unknown as AlertRow[];
  return rows.map((r) => rowToAlert({ ...r }));
}

export function listActiveAlertPairs(db = getDb()): Array<{ symbol: string; tf: TF }> {
  const rows = db
    .prepare('SELECT DISTINCT symbol, tf FROM price_alerts WHERE active = 1')
    .all() as Array<{ symbol: string; tf: TF }>;
  return rows.map((r) => ({ symbol: String(r.symbol), tf: r.tf }));
}

export function createPriceAlert(
  input: { symbol: string; tf: TF; condition: AlertCondition; targetPrice: number | null; digits: number; note: string },
  db = getDb(),
  user: string = OWNER,
): PriceAlert {
  const alert: PriceAlert = {
    id: randomUUID(),
    symbol: input.symbol,
    tf: input.tf,
    condition: input.condition,
    targetPrice: input.targetPrice,
    digits: input.digits,
    note: input.note.slice(0, 300),
    active: true,
    createdAt: Math.floor(Date.now() / 1000),
    triggeredAt: null,
  };
  db.prepare(
    `INSERT INTO price_alerts (id, symbol, tf, condition, target_price, digits, note, active, created_at, triggered_at, last_message, user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, NULL, ?)`,
  ).run(alert.id, alert.symbol, alert.tf, alert.condition, alert.targetPrice, alert.digits, alert.note, alert.createdAt, user);
  return alert;
}

export function updatePriceAlert(
  id: string,
  patch: { active?: boolean; note?: string },
  db = getDb(),
  user: string = OWNER,
): PriceAlert {
  const row = db.prepare('SELECT * FROM price_alerts WHERE id = ? AND user_id = ?').get(id, user) as AlertRow | undefined;
  if (!row) throw new Error('Alert not found');
  const nextActive = patch.active !== undefined ? (patch.active ? 1 : 0) : row.active;
  const nextTriggered = patch.active === true ? null : row.triggered_at;
  const nextNote = typeof patch.note === 'string' ? patch.note.slice(0, 300) : row.note;
  db.prepare('UPDATE price_alerts SET active = ?, triggered_at = ?, note = ? WHERE id = ?').run(
    nextActive,
    nextTriggered,
    nextNote,
    id,
  );
  const updated = db.prepare('SELECT * FROM price_alerts WHERE id = ?').get(id) as unknown as AlertRow;
  return rowToAlert({ ...updated });
}

export function deletePriceAlert(id: string, db = getDb(), user: string = OWNER): void {
  const info = db.prepare('DELETE FROM price_alerts WHERE id = ? AND user_id = ?').run(id, user);
  if (Number(info.changes) === 0) throw new Error('Alert not found');
}

/** Atomically disarm and record a triggered alert so concurrent ticks never fire twice. */
export function triggerAlertIfActive(id: string, message: string, nowSec = Math.floor(Date.now() / 1000), db = getDb()): PriceAlert | null {
  const info = db
    .prepare('UPDATE price_alerts SET active = 0, triggered_at = ?, last_message = ? WHERE id = ? AND active = 1')
    .run(nowSec, message, id);
  if (Number(info.changes) === 0) return null;
  const row = db.prepare('SELECT * FROM price_alerts WHERE id = ?').get(id) as AlertRow | undefined;
  return row ? rowToAlert({ ...row }) : null;
}

export interface TriggeredAlertEvent {
  alert: PriceAlert;
  message: string;
  /** Owner of the alert: only their sockets and push subscriptions are notified. */
  user: string;
}

/** Evaluate every active alert for `(symbol, tf)` and dispatch Telegram + Web Push for hits. */
export function checkAndDispatchAlerts(
  symbol: string,
  tf: TF,
  candle: Candle,
  analysis: Analysis | undefined,
  db = getDb(),
): TriggeredAlertEvent[] {
  const rows = db
    .prepare('SELECT * FROM price_alerts WHERE symbol = ? AND tf = ? AND active = 1')
    .all(symbol, tf) as unknown as AlertRow[];
  const fired: TriggeredAlertEvent[] = [];

  for (const r of rows) {
    const candidate = rowToAlert({ ...r });
    const message = evaluateAlert(candidate, candle, analysis);
    if (!message) continue;
    const triggered = triggerAlertIfActive(candidate.id, message, Math.floor(Date.now() / 1000), db);
    if (!triggered) continue;
    const user = r.user_id ?? OWNER;
    fired.push({ alert: triggered, message, user });
    // Telegram goes to the owner's chat, so other users' alerts stay out of it.
    if (isOwner(user)) void sendAlertMessage(`🔔 ${message}`);
    void broadcastWebPush({ title: `SMC Desk · ${symbol}`, body: message, tag: triggered.id }, db, user);
  }
  return fired;
}

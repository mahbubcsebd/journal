import type { DatabaseSync } from 'node:sqlite';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';
import { getDb } from './db.js';
import { OWNER } from './users.js';

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

const DEFAULT_SUBJECT = 'mailto:admin@smc-desk.local';

/**
 * Resolve VAPID keypair: honor server/.env when set, otherwise generate once
 * and persist in SQLite `app_meta` so browser push subscriptions survive restarts.
 */
export function getVapidConfig(db = getDb()): VapidConfig {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;
  if (envPub && envPriv) return { publicKey: envPub, privateKey: envPriv, subject };

  const read = db.prepare('SELECT value FROM app_meta WHERE key = ?');
  const pubRow = read.get('vapid_public_key') as { value: string } | undefined;
  const privRow = read.get('vapid_private_key') as { value: string } | undefined;
  if (pubRow?.value && privRow?.value) {
    return { publicKey: pubRow.value, privateKey: privRow.value, subject };
  }

  const keys = generateVAPIDKeys();
  const save = db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  );
  save.run('vapid_public_key', keys.publicKey);
  save.run('vapid_private_key', keys.privateKey);
  return { publicKey: keys.publicKey, privateKey: keys.privateKey, subject };
}

/** A browser endpoint belongs to whoever subscribed it last. */
export function savePushSubscription(sub: StoredSubscription, db = getDb(), user: string = OWNER): void {
  db.prepare(
    `INSERT INTO push_subscriptions (endpoint, subscription_json, created_at, user_id)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       subscription_json = excluded.subscription_json,
       created_at = excluded.created_at,
       user_id = excluded.user_id`,
  ).run(sub.endpoint, JSON.stringify(sub), Math.floor(Date.now() / 1000), user);
}

export function deletePushSubscription(endpoint: string, db = getDb(), user: string = OWNER): void {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, user);
}

export function countPushSubscriptions(db = getDb(), user: string = OWNER): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(user) as
    | { n: number }
    | undefined;
  return Number(row?.n ?? 0);
}

export function listPushSubscriptions(db = getDb(), user: string = OWNER): StoredSubscription[] {
  const rows = db
    .prepare('SELECT subscription_json FROM push_subscriptions WHERE user_id = ?')
    .all(user) as Array<{ subscription_json: string }>;
  const out: StoredSubscription[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.subscription_json) as StoredSubscription);
    } catch {
      // Ignore malformed rows cleanly.
    }
  }
  return out;
}

/** Sends a notification to every browser one user subscribed. */
export async function broadcastWebPush(
  payload: PushPayload,
  db = getDb(),
  user: string = OWNER,
): Promise<{ sent: number; removed: number }> {
  const subs = listPushSubscriptions(db, user);
  if (subs.length === 0) return { sent: 0, removed: 0 };

  const vapid = getVapidConfig(db);
  setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  const body = JSON.stringify(payload);

  let sent = 0;
  let removed = 0;
  for (const sub of subs) {
    try {
      await sendNotification(sub, body, { TTL: 3600 });
      sent += 1;
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {
        deletePushSubscription(sub.endpoint, db, user);
        removed += 1;
      } else {
        console.warn(`[Push] Failed delivering notification: ${(err as Error).message}`);
      }
    }
  }
  return { sent, removed };
}

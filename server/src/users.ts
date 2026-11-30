import type { NextFunction, Request, Response } from 'express';
import type { WebSocket } from 'ws';

/**
 * Multi-user support. The Journal proxy (the only client holding ACCESS_KEY)
 * sends the signed-in Journal user id in `x-smc-user`; WebSocket users come from
 * the signed token's `sub`. Requests without a user (localhost, own web app,
 * internal loopback) belong to the desk owner.
 *
 * The owner is the person whose MT5 account feeds this server: only the owner
 * sees account balance, MT5-synced trades, the risk guard's account data and
 * Telegram alerts. Every other user gets their own journal, alerts and push.
 */
export const USER_HEADER = 'x-smc-user';
export const OWNER = 'owner';

const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Journal user id of the desk owner (OWNER_USER_ID in server/.env). */
export const OWNER_USER_ID = (process.env.OWNER_USER_ID ?? '').trim();

/** Maps a raw user id to a storage key; null when the id is malformed. */
export function resolveUser(raw: unknown, ownerId: string = OWNER_USER_ID): string | null {
  if (raw === undefined || raw === null || raw === '') return OWNER;
  if (typeof raw !== 'string' || !USER_ID_PATTERN.test(raw)) return null;
  if (raw === OWNER || (ownerId && raw === ownerId)) return OWNER;
  return raw;
}

export function isOwner(user: string): boolean {
  return user === OWNER;
}

/** Express middleware: validates `x-smc-user` and stores the result in res.locals.user. */
export function attachUser(req: Request, res: Response, next: NextFunction) {
  const user = resolveUser(req.get(USER_HEADER));
  if (user === null) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }
  res.locals.user = user;
  next();
}

export function userOf(res: Response): string {
  return typeof res.locals.user === 'string' ? res.locals.user : OWNER;
}

const socketUsers = new WeakMap<WebSocket, string>();

export function setSocketUser(ws: WebSocket, user: string) {
  socketUsers.set(ws, user);
}

export function socketUser(ws: WebSocket): string {
  return socketUsers.get(ws) ?? OWNER;
}

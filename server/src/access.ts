import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { CorsOptions } from 'cors';
import type { NextFunction, Request, Response } from 'express';
import { resolveUser } from './users.js';

/**
 * Optional shared key that guards every API route and the WebSocket when the
 * server is reachable from the internet (site on Vercel, server behind a tunnel).
 * Unset = open, which is fine on localhost / LAN.
 */
export const ACCESS_KEY = (process.env.ACCESS_KEY ?? '').trim();
export const MIN_KEY_LENGTH = 16;
export const KEY_HEADER = 'x-access-key';

/** Paths that stay public: uptime checks must work without the key. */
const PUBLIC_PATHS = new Set(['/api/health']);

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Constant-time comparison (hashing first makes the lengths equal). */
export function keyMatches(given: string | undefined | null, expected: string = ACCESS_KEY): boolean {
  if (!expected) return true;
  if (!given) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

export function requireAccessKey(req: Request, res: Response, next: NextFunction) {
  if (!ACCESS_KEY || req.method === 'OPTIONS' || PUBLIC_PATHS.has(req.path)) return next();
  if (keyMatches(req.get(KEY_HEADER))) return next();
  res.status(401).json({ error: 'Access key missing or wrong. Enter it in Settings.', code: 'unauthorized' });
}

/** Browsers cannot set headers on a WebSocket, so the key travels as `?key=`. */
export function wsKeyFromRequest(req: IncomingMessage): string | null {
  const url = new URL(req.url ?? '/', 'http://localhost');
  return url.searchParams.get('key');
}

/**
 * Optional secret shared with the Journal site. Journal signs short-lived
 * `?token=` values so its users can open the WebSocket without ever seeing
 * ACCESS_KEY. Format: base64url(JSON {sub, exp}) + "." + base64url(HMAC-SHA256).
 */
export const WS_SECRET = (process.env.WS_TOKEN_SECRET ?? '').trim();

/** Returns the token's `sub` (Journal user id) when it is signed and unexpired, else null. */
export function verifyWsTokenSub(
  token: string | null,
  secret: string = WS_SECRET,
  nowSec = Math.floor(Date.now() / 1000),
): string | null {
  if (!secret || !token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  if (!timingSafeEqual(digest(sig), digest(expected))) return null;
  try {
    const { exp, sub } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: unknown; sub?: unknown };
    if (typeof exp !== 'number' || exp <= nowSec) return null;
    return typeof sub === 'string' ? sub : '';
  } catch {
    return null;
  }
}

export function verifyWsToken(token: string | null, secret: string = WS_SECRET, nowSec = Math.floor(Date.now() / 1000)): boolean {
  return verifyWsTokenSub(token, secret, nowSec) !== null;
}

/** Storage user for a token-authenticated WebSocket, or null for key/localhost clients. */
export function wsTokenUser(req: IncomingMessage): string | null {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const sub = verifyWsTokenSub(url.searchParams.get('token'));
  if (sub === null) return null;
  // A signed token always names a user; a missing or malformed one gets an isolated bucket, never the owner's.
  return (sub && resolveUser(sub)) || UNKNOWN_TOKEN_USER;
}

const UNKNOWN_TOKEN_USER = 'unknown-token-user';

/** WebSocket upgrade is allowed with the raw key (own site) or a valid Journal token. */
export function wsAuthorized(req: IncomingMessage): boolean {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (verifyWsToken(url.searchParams.get('token'))) return true;
  return keyMatches(url.searchParams.get('key'));
}

/** CORS_ORIGINS=https://a.vercel.app,https://b.com limits browser origins; unset = any. */
export function corsOptions(raw: string | undefined = process.env.CORS_ORIGINS): CorsOptions {
  const origins = (raw ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (origins.length === 0) return {};
  return { origin: origins, allowedHeaders: ['Content-Type', KEY_HEADER] };
}

/** True when an Origin header is allowed by CORS_ORIGINS (no header = non-browser client, allowed). */
export function originAllowed(origin: string | undefined, raw: string | undefined = process.env.CORS_ORIGINS): boolean {
  const list = corsOptions(raw).origin;
  if (!Array.isArray(list) || !origin) return true;
  return list.includes(origin.replace(/\/$/, ''));
}

export function accessWarnings(): string[] {
  const warnings: string[] = [];
  if (ACCESS_KEY && ACCESS_KEY.length < MIN_KEY_LENGTH) {
    warnings.push(`ACCESS_KEY is shorter than ${MIN_KEY_LENGTH} characters; use a long random key.`);
  }
  if (!ACCESS_KEY && process.env.CORS_ORIGINS) {
    warnings.push('CORS_ORIGINS is set but ACCESS_KEY is not: anyone who finds the URL can use the API.');
  }
  return warnings;
}

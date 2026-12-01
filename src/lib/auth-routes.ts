import { withBase } from "./base-path";

/**
 * Where to send someone whose session cookie no longer works. The flag tells
 * the proxy to show the login page even though a (stale) cookie is present —
 * otherwise "/login → /dashboard → /login" would loop.
 */
export const SIGNED_OUT_URL = "/login?expired=1";

/** Better Auth endpoints (route: src/app/api/auth/[...all]) under the app base path. */
export const AUTH_BASE_PATH = withBase("/api/auth");

/**
 * The app is served under this path (https://mahbub.me/journal). Next.js adds it
 * to <Link>, router and redirect() itself; plain fetch(), <a>, <img>, forms,
 * window.location and service-worker URLs need it added with withBase().
 * Pass app-relative paths only: the app has its own "/journal" page, so a path
 * that already starts with the base path is still prefixed.
 */
export const BASE_PATH = "/journal";

/** Prefixes an app-relative path ("/api/x") with the base path; other strings pass through. */
export function withBase(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  return `${BASE_PATH}${path}`;
}

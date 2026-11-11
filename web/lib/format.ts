export function fmt(value: number, digits: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtR(r: number) {
  return `${r > 0 ? "+" : ""}${r.toFixed(2)} R`;
}

/** Clock times are shown in 12-hour form everywhere (e.g. "11 Nov, 2:30 pm"). */
export function fmtClock(t: number, local: boolean, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-GB", { ...opts, hour12: true, timeZone: local ? undefined : "UTC" }).format(new Date(t * 1000));
}

export function fmtTime(t: number, local: boolean) {
  return fmtClock(t, local, { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
}

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;

/** 1124 minutes -> "18h 44m". `t` supplies the unit labels (dur.d / dur.h / dur.m). */
export function fmtDuration(totalMinutes: number, t: (key: string) => string) {
  const minutes = Math.max(0, Math.round(totalMinutes));
  const d = Math.floor(minutes / MINUTES_PER_DAY);
  const h = Math.floor((minutes % MINUTES_PER_DAY) / MINUTES_PER_HOUR);
  const m = minutes % MINUTES_PER_HOUR;
  if (d > 0) return `${d}${t("dur.d")} ${h}${t("dur.h")}`;
  if (h > 0) return `${h}${t("dur.h")} ${m}${t("dur.m")}`;
  return `${m}${t("dur.m")}`;
}

export const COLORS = {
  ink: "#e7eeea",
  mute: "#8fa5a8",
  line: "#27434e",
  gold: "#e5b84b",
  jade: "#57bfa4",
  coral: "#e57b63",
};

export function rgba(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Server address. Set NEXT_PUBLIC_API_URL when the server is not on the same host. */
export function apiBase() {
  const env = process.env.NEXT_PUBLIC_API_URL;
  if (env) return env.replace(/\/$/, "");
  return `${window.location.protocol}//${window.location.hostname}:4000`;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiBase() + path, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}

/**
 * Lot size so that hitting the stop loses `riskMoney` (account in USD).
 * Standard contract sizes: gold 100 oz, silver 5000 oz, forex 100,000 units.
 * `exact` is false for crosses that are not quoted in USD (the result is then approximate).
 */
export function lotSize(symbol: string, entry: number, stop: number, riskMoney: number) {
  const s = symbol.toUpperCase();
  const contract = s.startsWith("XAU") ? 100 : s.startsWith("XAG") ? 5000 : s.startsWith("BTC") || s.startsWith("ETH") ? 1 : 100000;
  const quote = s.slice(3, 6);
  const base = s.slice(0, 3);
  let lossPerLot = Math.abs(entry - stop) * contract;
  let exact = true;
  if (quote !== "USD") {
    if (base === "USD") lossPerLot /= entry;
    else exact = false;
  }
  if (!(lossPerLot > 0)) return { lots: 0, loss: 0, exact };
  const lots = Math.floor((riskMoney / lossPerLot) * 100) / 100;
  // `loss` is what that rounded-down lot size actually loses at the stop.
  return { lots, loss: lots * lossPerLot, exact };
}

export function downloadFile(name: string, content: string | Blob, type = "text/plain") {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

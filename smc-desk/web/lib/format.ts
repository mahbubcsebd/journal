import type { SymbolInfo } from "./types";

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

const ACCESS_KEY_STORAGE = "smc.accessKey";

/** Server access key (only needed when the server sets ACCESS_KEY). Kept in this browser only. */
export function getAccessKey(): string {
  try {
    return window.localStorage.getItem(ACCESS_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

export function setAccessKey(key: string) {
  try {
    const trimmed = key.trim();
    if (trimmed) window.localStorage.setItem(ACCESS_KEY_STORAGE, trimmed);
    else window.localStorage.removeItem(ACCESS_KEY_STORAGE);
  } catch {
    // storage blocked (private mode): key just will not persist
  }
}

/** Headers for every server request: JSON body type plus the access key when set. */
export function apiHeaders(json = false): Record<string, string> {
  const key = getAccessKey();
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(key ? { "x-access-key": key } : {}),
  };
}

/** WebSocket URL; the key goes in the query because browsers cannot set WS headers. */
export function wsUrl(): string {
  const key = getAccessKey();
  const base = `${apiBase().replace(/^http/, "ws")}/ws`;
  return key ? `${base}?key=${encodeURIComponent(key)}` : base;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiBase() + path, {
    ...init,
    headers: apiHeaders(Boolean(init?.body)),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}

/**
 * Lot size so that hitting the stop loses `riskMoney` (account in USD).
 * Uses exact MT5 broker `SymbolInfo` tick value / tick size / step when
 * available, falling back to standard contract size estimation.
 */
export function lotSize(symbol: string, entry: number, stop: number, riskMoney: number, info?: SymbolInfo | null) {
  const slDist = Math.abs(entry - stop);
  const hasSpec = Boolean(info && info.tradeTickSize > 0 && info.tradeTickValue > 0);
  if (!Number.isFinite(entry) || !Number.isFinite(stop) || !Number.isFinite(riskMoney) || slDist <= 0 || riskMoney <= 0) {
    return { lots: 0, loss: 0, exact: hasSpec };
  }

  let lossPerLot: number;
  let exact: boolean;
  if (hasSpec && info) {
    lossPerLot = (slDist / info.tradeTickSize) * info.tradeTickValue;
    exact = true;
  } else {
    const s = symbol.toUpperCase();
    const contract = s.startsWith("XAU") ? 100 : s.startsWith("XAG") ? 5000 : s.startsWith("BTC") || s.startsWith("ETH") ? 1 : 100000;
    const quote = s.slice(3, 6);
    const base = s.slice(0, 3);
    lossPerLot = slDist * contract;
    exact = true;
    if (quote !== "USD") {
      if (base === "USD") lossPerLot /= entry;
      else exact = false;
    }
  }
  if (!(lossPerLot > 0)) return { lots: 0, loss: 0, exact };

  const step = info && info.volumeStep > 0 ? info.volumeStep : 0.01;
  const minVol = info && info.volumeMin > 0 ? info.volumeMin : 0.01;
  const maxVol = info && info.volumeMax > 0 ? info.volumeMax : 1000;
  const stepped = Math.floor((riskMoney / lossPerLot + 1e-12) / step) * step;
  const lots = Math.min(maxVol, Number(stepped.toFixed(6)));
  if (lots < minVol) return { lots: 0, loss: 0, exact };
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

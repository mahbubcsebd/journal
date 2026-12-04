import { renderSetupChart } from './chartImage.js';
import { confirmedNow } from './confirmAlert.js';
import { getEconomicNews } from './news.js';
import type { Analysis, Candle, Grade, TF } from './types.js';
import { TIMEFRAMES } from './types.js';

/**
 * Optional Telegram alerts. They work even when no browser is open.
 * Set TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and ALERT_WATCH in server/.env.
 */

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const CHAT = process.env.TELEGRAM_CHAT_ID ?? '';
const API = (process.env.TELEGRAM_API_BASE ?? 'https://api.telegram.org').replace(/\/$/, '');

export const telegramEnabled = Boolean(TOKEN && CHAT);

/** e.g. ALERT_WATCH=XAUUSD:M15,XAUUSD:H1 */
export const watchList: { symbol: string; tf: TF }[] = (process.env.ALERT_WATCH ?? 'XAUUSD:M15')
  .split(',')
  .map((s) => s.trim().split(':'))
  .filter((p): p is [string, TF] => p.length === 2 && TIMEFRAMES.includes(p[1] as TF))
  .map(([symbol, tf]) => ({ symbol, tf }));

const SEND_TIMEOUT_MS = 8000;
const PHOTO_TIMEOUT_MS = 20000;
/** Setups of this grade are sent with a chart image. */
const CHART_GRADE: Grade = 'A';

async function post(method: 'sendMessage' | 'sendPhoto', init: RequestInit, timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetch(`${API}/bot${TOKEN}/${method}`, { ...init, method: 'POST', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) console.warn(`Telegram ${method} failed: ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn(`Telegram ${method} failed: ${(err as Error).message}`);
    return false;
  }
}

const sendText = (text: string) =>
  post('sendMessage', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: CHAT, text }) }, SEND_TIMEOUT_MS);

/** Send a plain alert message to Telegram if bot credentials are configured. */
export async function sendAlertMessage(text: string): Promise<boolean> {
  if (!telegramEnabled) return false;
  return sendText(text);
}

function sendPhoto(caption: string, png: Buffer) {
  const form = new FormData();
  form.append('chat_id', CHAT);
  form.append('caption', caption);
  form.append('photo', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'setup.png');
  return post('sendPhoto', { body: form }, PHOTO_TIMEOUT_MS);
}

export interface AlertChange {
  text: string;
  /** send with a chart image of the setup */
  chart: boolean;
}

/** What changed between two analyses that is worth a message. */
export function describeChanges(prev: Analysis | undefined, next: Analysis, digits: number): AlertChange[] {
  if (!prev) return [];
  const f = (v: number) => v.toFixed(digits);
  const tag = `${next.symbol} ${next.tf}`;
  const out: AlertChange[] = [];
  const s = next.setup;
  if (s && s.obId !== prev.setup?.obId) {
    out.push({
      text: `${tag}: new ${s.dir === 'bull' ? 'BUY' : 'SELL'} setup, grade ${s.grade}\nEntry ${f(s.entry)}  Stop ${f(s.stop)}  Target ${f(s.target)}  (${s.rr.toFixed(1)}R)`,
      chart: s.grade === CHART_GRADE,
    });
  } else if (s && s.tapped && prev.setup && !prev.setup.tapped) {
    out.push({
      text: `${tag}: price reached the ${s.dir === 'bull' ? 'buy' : 'sell'} zone at ${f(s.entry)}. Check a lower timeframe for confirmation.`,
      chart: false,
    });
  }
  const lastNew = next.events[next.events.length - 1];
  const lastOld = prev.events[prev.events.length - 1];
  if (lastNew && lastNew.type === 'CHoCH' && lastNew.time !== lastOld?.time) {
    out.push({ text: `${tag}: ${lastNew.dir === 'bull' ? 'bullish' : 'bearish'} change of character through ${f(lastNew.price)}`, chart: false });
  }
  const j = next.judas;
  if (j && j.time !== prev.judas?.time) {
    out.push({
      text: `${tag}: Judas swing. Price swept the Asian ${j.side} at ${f(j.level)} (to ${f(j.extreme)}) and closed back inside. Watch for ${j.dir === 'bull' ? 'buys' : 'sells'}.`,
      chart: false,
    });
  }
  return out;
}

/** setup + candle already announced, so a recompute does not repeat it */
const confirmSent = new Map<string, string>();

function describeConfirmation(next: Analysis, digits: number, candles: Candle[]): AlertChange | null {
  const found = confirmedNow(next, candles);
  if (!found) return null;
  const market = `${next.symbol}:${next.tf}`;
  if (confirmSent.get(market) === found.key) return null;
  confirmSent.set(market, found.key);
  const { setup, trigger, stop } = found;
  return {
    text: `✅ ${next.symbol} ${next.tf}: ${setup.dir === 'bull' ? 'BUY' : 'SELL'} confirmed (${trigger.kind}) in the zone\nEnter near ${candles[candles.length - 1].close.toFixed(digits)}  Stop ${stop.toFixed(digits)}  Target ${setup.target.toFixed(digits)}`,
    chart: false,
  };
}

/** Sent once when the watched feed stops delivering candles, and once when it is back. */
export function notifyFeed(lost: boolean, markets: string[], silentSec: number) {
  if (!telegramEnabled) return;
  const list = markets.join(', ');
  void sendText(
    lost
      ? `⚠️ Price feed lost: no data for ${list} in the last ${silentSec}s. Alerts are paused. Check that MetaTrader 5 and the bridge are running.`
      : `✅ Price feed is back for ${list}. Alerts are running again.`,
  );
}

/** Warning line when a release is inside its alert window, so a setup alert is never read without it. */
async function newsWarning(symbol: string): Promise<string> {
  try {
    const { alert } = await getEconomicNews(symbol);
    if (!alert) return '';
    const m = alert.minutesUntil;
    const when = m > 0 ? `in ${m} min` : m === 0 ? 'now' : `${-m} min ago`;
    return `\n⚠️ ${alert.event.impact}-impact news: ${alert.event.country} ${alert.event.title} (${when}). Spread and spikes likely — wait before entering.`;
  } catch (err) {
    console.warn(`News check for alert failed: ${(err as Error).message}`);
    return '';
  }
}

async function deliver(change: AlertChange, warning: string, next: Analysis, digits: number, candles: Candle[]) {
  const text = change.text + warning;
  if (change.chart) {
    try {
      if (await sendPhoto(text, renderSetupChart(candles, next, digits))) return;
    } catch (err) {
      console.warn(`Chart image for alert failed: ${(err as Error).message}`);
    }
  }
  // Also the fallback when the image could not be made or sent.
  await sendText(text);
}

/** `candles` are the closed candles the analysis was made from. */
export function notify(prev: Analysis | undefined, next: Analysis, digits: number, candles: Candle[]) {
  if (!telegramEnabled) return;
  if (!watchList.some((w) => w.symbol === next.symbol && w.tf === next.tf)) return;
  const confirmation = describeConfirmation(next, digits, candles);
  const changes = [...describeChanges(prev, next, digits), ...(confirmation ? [confirmation] : [])];
  if (!changes.length) return;
  void newsWarning(next.symbol).then(async (warning) => {
    for (const change of changes) await deliver(change, warning, next, digits, candles);
  });
}

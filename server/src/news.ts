import { formatZodError, rawNewsFeedSchema } from './schemas.js';
import type { EconomicEvent, NewsAlert, NewsResponse } from './types.js';

const CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
/** After a failed fetch wait this long, so a rate-limited feed is not hit on every client poll. */
const RETRY_AFTER_FAIL_MS = 3 * 60 * 1000;
/** Alert windows in minutes around the release time. */
const HIGH_WINDOW = { before: 45, after: 15 };
const MEDIUM_WINDOW = { before: 20, after: 10 };

let cachedEvents: EconomicEvent[] = [];
let lastFetchTime = 0;
let lastFailTime = 0;
let fetchPromise: Promise<EconomicEvent[]> | null = null;

function normalizeImpact(impact: string): 'High' | 'Medium' | 'Low' {
  const lower = (impact || '').toLowerCase();
  if (lower.includes('high')) return 'High';
  if (lower.includes('med')) return 'Medium';
  return 'Low';
}

async function fetchCalendar(): Promise<EconomicEvent[]> {
  const now = Date.now();
  if (cachedEvents.length > 0 && now - lastFetchTime < CACHE_TTL_MS) {
    return cachedEvents;
  }
  if (now - lastFailTime < RETRY_AFTER_FAIL_MS) return cachedEvents;

  if (fetchPromise) return fetchPromise;

  fetchPromise = (async () => {
    try {
      const res = await fetch(CALENDAR_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SMC-Desk/1.0' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parsedFeed = rawNewsFeedSchema.safeParse(await res.json());
      if (!parsedFeed.success) throw new Error(`Invalid news feed: ${formatZodError(parsedFeed.error)}`);

      const parsed: EconomicEvent[] = parsedFeed.data
        .filter((d) => d.title && d.date)
        .map((d) => {
          const dt = new Date(d.date);
          const timestamp = Math.floor(dt.getTime() / 1000);
          return {
            id: `${d.country}-${timestamp}-${d.title.replace(/\s+/g, '_')}`,
            title: d.title.trim(),
            country: (d.country || '').trim().toUpperCase(),
            date: d.date,
            timestamp,
            impact: normalizeImpact(d.impact),
            forecast: d.forecast?.trim() || undefined,
            previous: d.previous?.trim() || undefined,
          };
        })
        .filter((e) => Number.isFinite(e.timestamp))
        .sort((a, b) => a.timestamp - b.timestamp);

      cachedEvents = parsed;
      lastFetchTime = Date.now();
      return parsed;
    } catch (err) {
      console.error('[News] Failed to fetch economic calendar:', err);
      lastFailTime = Date.now();
      // Return cached if available even if stale
      return cachedEvents;
    } finally {
      fetchPromise = null;
    }
  })();

  return fetchPromise;
}

export function getSymbolCurrencies(symbol: string): string[] {
  const s = symbol.toUpperCase();
  if (s.includes('XAU') || s.includes('GOLD')) return ['USD'];
  if (s.length === 6) return [s.slice(0, 3), s.slice(3, 6)];
  return ['USD'];
}

export async function getEconomicNews(symbol = 'XAUUSD'): Promise<NewsResponse> {
  const allEvents = await fetchCalendar();
  const currencies = getSymbolCurrencies(symbol);
  const nowSec = Math.floor(Date.now() / 1000);

  // Filter events relevant to symbol or all major USD events
  const relevantEvents = allEvents.filter((e) => currencies.includes(e.country));

  // Upcoming high impact in the current week (from 1 hour ago onward)
  const upcomingHighImpact = relevantEvents.filter(
    (e) => (e.impact === 'High' || e.impact === 'Medium') && e.timestamp >= nowSec - 3600
  );

  const nextEvent = upcomingHighImpact.find((e) => e.timestamp >= nowSec) ?? null;

  // Active alert. Priority: upcoming High, just-released High, upcoming Medium, just-released Medium.
  // An upcoming release always beats one that is already out.
  const minutesTo = (e: EconomicEvent) => Math.round((e.timestamp - nowSec) / 60);
  const inWindow = (impact: EconomicEvent['impact'], w: { before: number; after: number }) =>
    relevantEvents.filter((e) => e.impact === impact && minutesTo(e) >= -w.after && minutesTo(e) <= w.before);
  const pick = (list: EconomicEvent[]) => list.find((e) => e.timestamp >= nowSec) ?? list[list.length - 1];

  const high = pick(inWindow('High', HIGH_WINDOW));
  const chosen = high ?? pick(inWindow('Medium', MEDIUM_WINDOW));
  const alert: NewsAlert | null = chosen
    ? { active: true, event: chosen, minutesUntil: minutesTo(chosen), level: high ? 'warning' : 'caution' }
    : null;

  return {
    events: relevantEvents,
    upcomingHighImpact,
    nextEvent,
    alert,
  };
}

import { inSession, SESSIONS } from './analysis/sessions.js';
import type {
  CalendarDayCell,
  JournalAnalytics,
  JournalBucketStats,
  JournalEquityPoint,
  JournalTrade,
  SessionKey,
  SetupBucketKey,
  WeekdayKey,
} from './types.js';
import { SESSION_KEYS, WEEKDAY_KEYS } from './types.js';

const DAY_SEC = 86400;
const SETUP_KEYS: readonly SetupBucketKey[] = ['A', 'B', 'C', 'none'];
const UTC_DAY_TO_KEY: readonly WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function isFinishedTrade(t: JournalTrade): boolean {
  return t.resultR !== undefined || t.pnlUsd !== undefined;
}

export function isWinningTrade(t: JournalTrade): boolean {
  return t.resultR !== undefined ? t.resultR > 0 : (t.pnlUsd ?? 0) > 0;
}

function round(val: number, decimals = 4): number {
  const n = Number(val.toFixed(decimals));
  return Object.is(n, -0) ? 0 : n;
}

function tradeTimestamp(t: JournalTrade): number {
  return t.filledAt ?? t.createdAt;
}

function tradeCloseTimestamp(t: JournalTrade): number {
  return t.closedAt ?? t.filledAt ?? t.createdAt;
}

function classifySession(unixSec: number): SessionKey {
  for (const rule of SESSIONS) {
    if (inSession(rule, unixSec)) return rule.name;
  }
  return 'off';
}

function summarizeBucket(list: readonly JournalTrade[]): JournalBucketStats {
  const trades = list.length;
  const wins = list.filter(isWinningTrade).length;
  let totalR = 0;
  let rTrades = 0;
  let totalUsd = 0;
  let usdTrades = 0;

  for (const t of list) {
    if (t.resultR !== undefined) {
      totalR += t.resultR;
      rTrades += 1;
    }
    if (t.pnlUsd !== undefined) {
      totalUsd += t.pnlUsd;
      usdTrades += 1;
    }
  }

  return {
    trades,
    wins,
    winRate: trades > 0 ? round(wins / trades, 4) : 0,
    totalR: round(totalR, 4),
    avgR: rTrades > 0 ? round(totalR / rTrades, 4) : 0,
    totalUsd: round(totalUsd, 2),
    rTrades,
    usdTrades,
  };
}

function bucketByKey<K extends string>(
  keys: readonly K[],
  trades: readonly JournalTrade[],
  pick: (t: JournalTrade) => K,
): Record<K, JournalBucketStats> {
  const groups = new Map<K, JournalTrade[]>(keys.map((k) => [k, []]));
  for (const t of trades) {
    const key = pick(t);
    groups.get(key)?.push(t);
  }
  const out = {} as Record<K, JournalBucketStats>;
  for (const k of keys) {
    out[k] = summarizeBucket(groups.get(k) ?? []);
  }
  return out;
}

function buildCalendar(done: readonly JournalTrade[], nowSec: number): CalendarDayCell[] {
  const byDate = new Map<string, { trades: number; wins: number; totalR: number; totalUsd: number }>();
  for (const t of done) {
    const date = new Date(tradeCloseTimestamp(t) * 1000).toISOString().slice(0, 10);
    const cur = byDate.get(date) ?? { trades: 0, wins: 0, totalR: 0, totalUsd: 0 };
    cur.trades += 1;
    if (isWinningTrade(t)) cur.wins += 1;
    if (t.resultR !== undefined) cur.totalR += t.resultR;
    if (t.pnlUsd !== undefined) cur.totalUsd += t.pnlUsd;
    byDate.set(date, cur);
  }

  const todayMidnight = Math.floor(nowSec / DAY_SEC) * DAY_SEC;
  const monOffset = (new Date(todayMidnight * 1000).getUTCDay() + 6) % 7;
  const start = todayMidnight - (monOffset + 11 * 7) * DAY_SEC;
  const totalDays = 11 * 7 + monOffset + 1;

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < totalDays; i++) {
    const ts = start + i * DAY_SEC;
    const d = new Date(ts * 1000);
    const date = d.toISOString().slice(0, 10);
    const agg = byDate.get(date);
    cells.push({
      date,
      weekday: (d.getUTCDay() + 6) % 7,
      trades: agg?.trades ?? 0,
      wins: agg?.wins ?? 0,
      totalR: round(agg?.totalR ?? 0, 2),
      totalUsd: round(agg?.totalUsd ?? 0, 2),
    });
  }
  return cells;
}

/** Pure breakdown, equity curve and 12-week calendar heatmap for finished journal trades. */
export function analyzeJournal(trades: readonly JournalTrade[], nowSec = Math.floor(Date.now() / 1000)): JournalAnalytics {
  const done = trades.filter(isFinishedTrade).sort((a, b) => tradeCloseTimestamp(a) - tradeCloseTimestamp(b));

  const equityCurve: JournalEquityPoint[] = [];
  let cumulativeR = 0;
  let cumulativeUsd = 0;
  for (const t of done) {
    cumulativeR = round(cumulativeR + (t.resultR ?? 0), 4);
    cumulativeUsd = round(cumulativeUsd + (t.pnlUsd ?? 0), 2);
    equityCurve.push({
      time: tradeCloseTimestamp(t),
      cumulativeR,
      cumulativeUsd,
    });
  }

  return {
    overall: summarizeBucket(done),
    byGrade: bucketByKey(SETUP_KEYS, done, (t) => t.grade ?? 'none'),
    bySession: bucketByKey(SESSION_KEYS, done, (t) => classifySession(tradeTimestamp(t))),
    byWeekday: bucketByKey(WEEKDAY_KEYS, done, (t) => UTC_DAY_TO_KEY[new Date(tradeTimestamp(t) * 1000).getUTCDay()]),
    equityCurve,
    calendarDays: buildCalendar(done, nowSec),
  };
}


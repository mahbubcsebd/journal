import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeJournal } from './journalAnalytics.js';
import type { JournalTrade } from './types.js';

function makeTrade(overrides: Partial<JournalTrade> = {}): JournalTrade {
  return {
    id: 't-1',
    symbol: 'XAUUSD',
    tf: 'M15',
    dir: 'bull',
    grade: 'A',
    entry: 2650,
    stop: 2645,
    target: 2660,
    rr: 2,
    digits: 2,
    createdAt: Date.UTC(2026, 0, 14, 13, 0) / 1000, // Wed NY killzone in winter (13:00 UTC)
    filledAt: Date.UTC(2026, 0, 14, 13, 15) / 1000,
    closedAt: Date.UTC(2026, 0, 14, 14, 0) / 1000,
    status: 'won',
    resultR: 2,
    emotion: 'calm',
    note: '',
    ...overrides,
  };
}

test('analyzeJournal aggregates setup grade, session, weekday and equity curve without mutating inputs', () => {
  const jan12MonLondon = Date.UTC(2026, 0, 12, 8, 0) / 1000;
  const jan14WedNy = Date.UTC(2026, 0, 14, 13, 0) / 1000;
  const jan15ThuAsia = Date.UTC(2026, 0, 15, 2, 0) / 1000;

  const list: JournalTrade[] = [
    makeTrade({ id: '3', createdAt: jan15ThuAsia, filledAt: jan15ThuAsia, closedAt: jan15ThuAsia + 1800, grade: null, source: 'mt5', resultR: undefined, pnlUsd: 75, status: 'won' }),
    makeTrade({ id: '1', createdAt: jan12MonLondon, filledAt: jan12MonLondon, closedAt: jan12MonLondon + 3600, grade: 'A', resultR: 2, status: 'won' }),
    makeTrade({ id: '2', createdAt: jan14WedNy, filledAt: jan14WedNy, closedAt: jan14WedNy + 3600, grade: 'B', resultR: -1, status: 'lost' }),
    makeTrade({ id: 'pending', status: 'pending', resultR: undefined, pnlUsd: undefined }),
  ];
  const snapshot = list.map((x) => ({ ...x }));

  const analytics = analyzeJournal(list, Date.UTC(2026, 0, 16, 12, 0) / 1000);
  assert.deepEqual(list, snapshot);

  assert.equal(analytics.overall.trades, 3);
  assert.equal(analytics.overall.wins, 2);
  assert.equal(analytics.overall.totalR, 1);
  assert.equal(analytics.overall.totalUsd, 75);

  assert.equal(analytics.byGrade.A.totalR, 2);
  assert.equal(analytics.byGrade.B.totalR, -1);
  assert.equal(analytics.byGrade.none.totalUsd, 75);

  assert.equal(analytics.bySession.london.wins, 1);
  assert.equal(analytics.bySession.newyork.trades, 1);
  assert.equal(analytics.bySession.asia.totalUsd, 75);

  assert.equal(analytics.byWeekday.mon.totalR, 2);
  assert.equal(analytics.byWeekday.wed.totalR, -1);
  assert.equal(analytics.byWeekday.thu.totalUsd, 75);

  assert.equal(analytics.equityCurve.length, 3);
  assert.deepEqual(
    analytics.equityCurve.map((p) => [p.cumulativeR, p.cumulativeUsd]),
    [
      [2, 0],
      [1, 0],
      [1, 75],
    ],
  );
});

test('analyzeJournal builds a Monday-aligned 12-week calendar heatmap', () => {
  const nowSec = Date.UTC(2026, 0, 16, 15, 0) / 1000; // Friday
  const t1 = makeTrade({ closedAt: Date.UTC(2026, 0, 14, 15, 0) / 1000, resultR: 2 });
  const t2 = makeTrade({ id: 't-2', closedAt: Date.UTC(2026, 0, 14, 17, 0) / 1000, resultR: -1, status: 'lost' });

  const analytics = analyzeJournal([t1, t2], nowSec);
  assert.equal(analytics.calendarDays[0].weekday, 0);
  assert.equal(analytics.calendarDays[analytics.calendarDays.length - 1].date, '2026-01-16');

  const jan14 = analytics.calendarDays.find((d) => d.date === '2026-01-14');
  assert.ok(jan14);
  assert.equal(jan14.trades, 2);
  assert.equal(jan14.wins, 1);
  assert.equal(jan14.totalR, 1);
});


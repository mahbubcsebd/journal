import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backtest,
  buildCheckBreakdown,
  createHtfTrendTracker,
  DEFAULT_BACKTEST_CONFIG,
  sessionAt,
  stepOpenTrade,
  summarize,
  tryFillPending,
  weekdayAt,
  type OpenTradeState,
} from './backtest.js';
import type { BacktestConfig, Candle, Setup } from './types.js';

function makeSetup(overrides: Partial<Setup> = {}): Setup {
  return {
    dir: 'bull',
    obId: 'ob-1',
    zoneTop: 2652,
    zoneBottom: 2645,
    entry: 2650,
    stop: 2645,
    target: 2665,
    targetKind: 'FIXED',
    rr: 3,
    grade: 'A',
    checks: [],
    tapped: false,
    ...overrides,
  };
}

function makeOpen(setup: Setup, overrides: Partial<OpenTradeState> = {}): OpenTradeState {
  return {
    setup,
    signalTime: 1000,
    entryTime: 1900,
    activeStop: setup.stop,
    remaining: 1,
    realizedR: 0,
    partialTaken: false,
    movedToBe: false,
    ...overrides,
  };
}

test('stepOpenTrade takes 50% partial TP at +1R, moves SL to BE, and does not mutate state', () => {
  const cfg: BacktestConfig = { spread: 0, commissionR: 0.05, partialTp: true, breakEven: true };
  const setup = makeSetup(); // risk=5, +1R=2655, target=2665 (3R)
  const initial = makeOpen(setup);

  // Candle hits +1R (2656) without hitting SL or TP.
  const step1 = stepOpenTrade(initial, { time: 2800, open: 2651, high: 2656, low: 2650.5, close: 2654 }, cfg);
  assert.equal(initial.movedToBe, false);
  assert.equal('open' in step1, true);
  if (!('open' in step1)) return;

  assert.equal(step1.open.partialTaken, true);
  assert.equal(step1.open.movedToBe, true);
  assert.equal(step1.open.activeStop, 2650);
  assert.equal(step1.open.remaining, 0.5);
  assert.equal(step1.open.realizedR, 0.5);

  // Branch A: subsequent bar stops out at BE -> +0.5 - 0.05 = +0.45R
  const stoppedAtBe = stepOpenTrade(step1.open, { time: 3700, open: 2653, high: 2654, low: 2649.5, close: 2650 }, cfg);
  assert.equal('done' in stoppedAtBe, true);
  if ('done' in stoppedAtBe) {
    assert.equal(stoppedAtBe.done.exitReason, 'be');
    assert.equal(stoppedAtBe.done.resultR, 0.45);
  }

  // Branch B: subsequent bar hits full 3R TP -> 0.5*1 + 0.5*3 - 0.05 = +1.95R
  const fullTp = stepOpenTrade(step1.open, { time: 3700, open: 2654, high: 2666, low: 2653, close: 2665 }, cfg);
  assert.equal('done' in fullTp, true);
  if ('done' in fullTp) {
    assert.equal(fullTp.done.exitReason, 'tp');
    assert.equal(fullTp.done.resultR, 1.95);
  }

  // Branch C: conservative order — BE stop + target in same candle counts as BE stop
  const both = stepOpenTrade(step1.open, { time: 3700, open: 2651, high: 2666, low: 2649, close: 2665 }, cfg);
  assert.equal('done' in both, true);
  if ('done' in both) {
    assert.equal(both.done.exitReason, 'be');
    assert.equal(both.done.resultR, 0.45);
  }
});

test('tryFillPending and stepOpenTrade apply Bid/Ask spread on fills and exits', () => {
  const cfg: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, spread: 0.5 };
  const buy = makeSetup({ entry: 2650, stop: 2645, target: 2660, rr: 2 });
  const pending = { setup: buy, signalTime: 900, index: 10 };

  // Bid low 2649.6 + spread 0.5 = Ask 2650.1 > 2650 -> not filled yet
  const noFill = tryFillPending(pending, { time: 1800, open: 2652, high: 2653, low: 2649.6, close: 2651 }, 11, cfg);
  assert.equal(noFill.status, 'pending');

  // Bid low 2649.4 + spread 0.5 = Ask 2649.9 <= 2650 -> filled cleanly
  const filled = tryFillPending(pending, { time: 2700, open: 2651, high: 2652, low: 2649.4, close: 2650 }, 12, cfg);
  assert.equal(filled.status, 'opened');

  // Bear trade stops on Ask = Bid high + spread
  const sell = makeSetup({ dir: 'bear', entry: 2650, stop: 2655, target: 2640, rr: 2 });
  const sellOpen = makeOpen(sell);
  const sellStopped = stepOpenTrade(sellOpen, { time: 2700, open: 2649, high: 2654.6, low: 2648, close: 2654 }, cfg);
  assert.equal('done' in sellStopped, true);
  if ('done' in sellStopped) {
    assert.equal(sellStopped.done.exitReason, 'sl');
    assert.equal(sellStopped.done.resultR, -1);
  }
});

test('createHtfTrendTracker never leaks unclosed HTF candles to LTF bars', () => {
  const h4Sec = 14400;
  const start = 1_700_000_000;
  const htfCandles: Candle[] = [];

  // Build 96 H4 bars (6 cycles of 16 bars: 8 up +5, 8 down -3) -> clear uptrend ('bull').
  let price = 2400;
  for (let i = 0; i < 96; i++) {
    const up = i % 16 < 8;
    const open = price;
    const close = up ? price + 5 : price - 3;
    htfCandles.push({
      time: start + i * h4Sec,
      open,
      high: Math.max(open, close) + 1,
      low: Math.min(open, close) - 1,
      close,
    });
    price = close;
  }

  // Append a 97th H4 candle that crashes hard to reverse structure bearish.
  const crashIdx = 96;
  const crashStart = start + crashIdx * h4Sec;
  htfCandles.push({
    time: crashStart,
    open: price,
    high: price + 2,
    low: 2100,
    close: 2120,
  });

  const tracker = createHtfTrendTracker(htfCandles, 'H4', 'XAUUSD');

  // At M15 bar closing halfway through the crashing H4 bar: trend MUST remain 'bull' (zero look-ahead).
  assert.equal(tracker(crashStart + 7200), 'bull');

  // Once the H4 crash bar closes (crashStart + h4Sec), the bearish break becomes visible.
  assert.equal(tracker(crashStart + h4Sec), 'bear');
});

test('summarize and backtest compute valid stats without mutating candles', async () => {
  const m15Sec = 900;
  const baseTime = 1_700_000_000;
  const candles: Candle[] = [];
  for (let i = 0; i < 220; i++) {
    const swing = Math.sin(i / 5) * 8 + i * 0.25;
    const o = 2600 + swing;
    candles.push({
      time: baseTime + i * m15Sec,
      open: o,
      high: o + 4,
      low: o - 4,
      close: o + (i % 5 === 0 ? -3 : 2),
    });
  }

  const snapshot = candles.map((c) => ({ ...c }));
  const res = await backtest(candles, 'XAUUSD', 'M15', 2, {
    config: { spread: 0.2, commissionR: 0.05, partialTp: true, breakEven: true },
  });

  assert.deepEqual(candles, snapshot);
  assert.equal(res.candles, 220);
  assert.equal(res.config?.partialTp, true);
  assert.equal(res.config?.breakEven, true);
  assert.equal(res.stats.trades, res.byGrade.A.trades + res.byGrade.B.trades + res.byGrade.C.trades);

  const s = summarize(
    [
      {
        dir: 'bull',
        grade: 'A',
        entry: 100,
        stop: 90,
        target: 120,
        rr: 2,
        signalTime: 1,
        entryTime: 2,
        exitTime: 3,
        resultR: 0,
        exitReason: 'be',
      },
      {
        dir: 'bull',
        grade: 'A',
        entry: 100,
        stop: 90,
        target: 120,
        rr: 2,
        signalTime: 4,
        entryTime: 5,
        exitTime: 6,
        resultR: 1.95,
        exitReason: 'tp',
      },
    ],
    1,
  );
  assert.equal(s.wins, 1);
  assert.equal(s.losses, 0);
  assert.equal(s.cancelled, 1);
  assert.equal(s.totalR, 1.95);
  assert.equal(s.expectancy, 0.975);
  assert.equal(s.avgWinR, 1.95);
  assert.equal(s.avgLossR, 0);

  // Verify session/weekday helpers and checklist breakdowns
  // 2024-01-08 (Monday) 08:00 UTC -> London killzone; 2024-01-09 (Tuesday) 02:00 UTC -> Asia
  const monLondon = Date.UTC(2024, 0, 8, 8, 0) / 1000;
  const tueAsia = Date.UTC(2024, 0, 9, 2, 0) / 1000;
  assert.equal(sessionAt(monLondon), 'london');
  assert.equal(weekdayAt(monLondon), 'mon');
  assert.equal(sessionAt(tueAsia), 'asia');
  assert.equal(weekdayAt(tueAsia), 'tue');

  const checks = buildCheckBreakdown([
    {
      dir: 'bull',
      grade: 'A',
      entry: 100,
      stop: 90,
      target: 120,
      rr: 2,
      signalTime: monLondon,
      entryTime: monLondon,
      exitTime: monLondon + 900,
      resultR: 2,
      checks: [
        { key: 'sweep', ok: true },
        { key: 'htf', ok: false },
      ],
    },
    {
      dir: 'bear',
      grade: 'B',
      entry: 100,
      stop: 110,
      target: 80,
      rr: 2,
      signalTime: tueAsia,
      entryTime: tueAsia,
      exitTime: tueAsia + 900,
      resultR: -1,
      checks: [
        { key: 'sweep', ok: false },
        { key: 'htf', ok: true },
      ],
    },
  ]);
  assert.equal(checks.sweep.passed.wins, 1);
  assert.equal(checks.sweep.failed.losses, 1);
  assert.equal(checks.htf.passed.avgR, -1);
});

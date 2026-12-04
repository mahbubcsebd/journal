import type {
  Analysis,
  Breaker,
  Candle,
  CheckWeights,
  DealingRange,
  Dir,
  FVG,
  KeyLevel,
  LiquidityLevel,
  NoteCode,
  OrderBlock,
  OteZone,
  SessionBox,
  Setup,
  SetupCheck,
  StructureEvent,
  Sweep,
  Swing,
  TargetKind,
  TF,
  Trend,
} from '../types.js';
import { TF_SECONDS } from '../types.js';
import { findInducements, isInducementSweptForOb } from './inducement.js';
import { findJudas, type AsiaRead } from './judas.js';
import { findNewYorkMidnightOpen, isAlignedWithNyo, type NyoLevel } from './nyo.js';
import { findSmtDivergence, smtPeerFor } from './smt.js';
import { scoreChecks } from './calibration.js';
import { SESSIONS, inSession, isKillzone, openHourUtc, sessionDay, sessionRule } from './sessions.js';

/**
 * Rule-based SMC / ICT engine.
 *
 * Every threshold is expressed in ATR so the same rules work on gold and on
 * forex pairs. All rules live in RULES — change them here to match the way you
 * define a valid setup.
 */
export const RULES = {
  /** bars on each side that a swing high/low must dominate */
  swingLen: 5,
  /** dealing range uses swings this many times larger */
  majorMult: 4,
  /** a displacement candle has a body of at least this many ATR */
  displacementATR: 1.4,
  /** ignore fair value gaps smaller than this many ATR */
  minFvgATR: 0.25,
  /** two highs/lows closer than this many ATR are "equal" */
  equalTolATR: 0.12,
  /** shrink an order block to its candle body when it is taller than this many ATR */
  maxObATR: 2,
  /** stop-loss buffer beyond the zone, in ATR */
  stopBufferATR: 0.25,
  /** minimum reward:risk for a liquidity target to be used */
  minRR: 1.5,
  /** a zone needs at least this score to be offered as a setup */
  minSetupScore: 3,
  /** ignore zones further from price than this many ATR */
  maxSetupDistanceATR: 10,
  /** optimal trade entry band, as retracement of the dealing range */
  ote: [0.62, 0.79] as const,
  /** round-number spacing is the smallest 1/2/5 step above this many ATR */
  roundStepATR: 5,
  /** a Judas swing must break the Asian range before New York opens and close back inside within this many minutes (at least 3 candles) */
  judasReclaimMin: 90,
};

export interface AnalyzeContext {
  symbol: string;
  tf: TF;
  htf?: TF | null;
  htfTrend?: Trend | null;
  peerCandles?: readonly Candle[];
  checkWeights?: Partial<CheckWeights>;
}

interface RawSwing {
  index: number;
  kind: 'high' | 'low';
  price: number;
  confirm: number;
}

interface RawFvg extends FVG {
  /** index of the middle candle */
  index: number;
  createdIndex: number;
}

interface RawOb extends OrderBlock {
  index: number;
  createdIndex: number;
  mitigatedIndex: number;
  invalid: boolean;
  invalidIndex: number;
}

/** High/low of the previous day or week, plus where the current one opened. */
function periods(c: Candle[], keyOf: (t: number) => number) {
  const n = c.length;
  const cur = keyOf(c[n - 1].time);
  let i = n - 1;
  let curHigh = -Infinity;
  let curLow = Infinity;
  let curFirst = n - 1;
  while (i >= 0 && keyOf(c[i].time) === cur) {
    curHigh = Math.max(curHigh, c[i].high);
    curLow = Math.min(curLow, c[i].low);
    curFirst = i;
    i--;
  }
  if (i < 0) return null;
  const prevKey = keyOf(c[i].time);
  let high = -Infinity;
  let low = Infinity;
  let first = i;
  let count = 0;
  while (i >= 0 && keyOf(c[i].time) === prevKey) {
    high = Math.max(high, c[i].high);
    low = Math.min(low, c[i].low);
    first = i;
    count++;
    i--;
  }
  // `complete` = the whole previous period is inside the loaded history.
  return { key: prevKey, curHigh, curLow, curFirst, high, low, first, complete: i >= 0 && count > 3 };
}

const dayOf = (t: number) => Math.floor(t / 86400);
/** Monday-based week number (1 Jan 1970 was a Thursday). */
const weekOf = (t: number) => Math.floor((dayOf(t) + 3) / 7);

export function computeATR(c: Candle[], period = 14): number[] {
  const out = new Array<number>(c.length).fill(0);
  let atr = 0;
  for (let i = 0; i < c.length; i++) {
    const tr =
      i === 0
        ? c[i].high - c[i].low
        : Math.max(
            c[i].high - c[i].low,
            Math.abs(c[i].high - c[i - 1].close),
            Math.abs(c[i].low - c[i - 1].close),
          );
    atr = i < period ? (atr * i + tr) / (i + 1) : (atr * (period - 1) + tr) / period;
    out[i] = atr;
  }
  return out;
}

function findSwings(c: Candle[], len: number): RawSwing[] {
  const res: RawSwing[] = [];
  for (let i = len; i < c.length - len; i++) {
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= len; k++) {
      if (c[i].high <= c[i - k].high || c[i].high < c[i + k].high) isHigh = false;
      if (c[i].low >= c[i - k].low || c[i].low > c[i + k].low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) res.push({ index: i, kind: 'high', price: c[i].high, confirm: i + len });
    if (isLow) res.push({ index: i, kind: 'low', price: c[i].low, confirm: i + len });
  }
  return res;
}

function emptyAnalysis(c: Candle[], ctx: AnalyzeContext, note: NoteCode): Analysis {
  const last = c[c.length - 1];
  return {
    symbol: ctx.symbol,
    tf: ctx.tf,
    trend: 'neutral',
    htf: ctx.htf ?? null,
    htfTrend: ctx.htfTrend ?? null,
    atr: 0,
    lastClose: last?.close ?? 0,
    lastTime: last?.time ?? 0,
    swings: [],
    events: [],
    orderBlocks: [],
    breakers: [],
    fvgs: [],
    liquidity: [],
    inducements: [],
    sweeps: [],
    range: null,
    ote: null,
    sessions: [],
    asia: null,
    judas: null,
    smt: null,
    levels: [],
    setup: null,
    setupNote: note,
  };
}

/** Analyse closed candles (oldest first). */
export function analyze(c: Candle[], ctx: AnalyzeContext): Analysis {
  const n = c.length;
  if (n < 60) return emptyAnalysis(c, ctx, 'few_candles');

  const len = RULES.swingLen;
  const atr = computeATR(c);
  const atrNow = atr[n - 1];
  const price = c[n - 1].close;
  const swings = findSwings(c, len);

  // Suffix extremes: has anything after index i traded above/below a level?
  const sufHigh = new Array<number>(n + 1).fill(-Infinity);
  const sufLow = new Array<number>(n + 1).fill(Infinity);
  for (let i = n - 1; i >= 0; i--) {
    sufHigh[i] = Math.max(sufHigh[i + 1], c[i].high);
    sufLow[i] = Math.min(sufLow[i + 1], c[i].low);
  }

  // ---- Fair value gaps -----------------------------------------------------
  const fvgsAll: RawFvg[] = [];
  for (let i = 2; i < n; i++) {
    const minGap = RULES.minFvgATR * atr[i];
    if (c[i].low - c[i - 2].high >= minGap && c[i].low > c[i - 2].high) {
      fvgsAll.push({
        id: `fvg-bull-${c[i - 1].time}`,
        dir: 'bull',
        top: c[i].low,
        bottom: c[i - 2].high,
        time: c[i - 1].time,
        mitigated: false,
        index: i - 1,
        createdIndex: i,
      });
    } else if (c[i - 2].low - c[i].high >= minGap && c[i - 2].low > c[i].high) {
      fvgsAll.push({
        id: `fvg-bear-${c[i - 1].time}`,
        dir: 'bear',
        top: c[i - 2].low,
        bottom: c[i].high,
        time: c[i - 1].time,
        mitigated: false,
        index: i - 1,
        createdIndex: i,
      });
    }
  }

  // ---- Market structure + order blocks ------------------------------------
  let trend: Trend = 'neutral';
  let lastHigh: (RawSwing & { broken: boolean }) | null = null;
  let lastLow: (RawSwing & { broken: boolean }) | null = null;
  let sp = 0;
  const events: (StructureEvent & { index: number })[] = [];
  const obMap = new Map<string, RawOb>();

  const buildOB = (dir: Dir, swingIndex: number, breakIndex: number, origin: 'BOS' | 'CHoCH') => {
    // Origin of the leg that broke structure.
    let o = swingIndex;
    for (let k = swingIndex; k <= breakIndex; k++) {
      if (dir === 'bull' ? c[k].low < c[o].low : c[k].high > c[o].high) o = k;
    }
    // Last opposite-coloured candle at or just before the origin.
    let k = o;
    for (let b = 0; b < 4 && o - b >= 0; b++) {
      const cand = c[o - b];
      const opposite = dir === 'bull' ? cand.close < cand.open : cand.close > cand.open;
      if (opposite) {
        k = o - b;
        break;
      }
    }
    const a = atr[breakIndex] || atrNow;
    let top: number;
    let bottom: number;
    if (dir === 'bull') {
      bottom = Math.min(c[k].low, c[o].low);
      top = c[k].high;
      if (top - bottom > RULES.maxObATR * a) top = Math.max(c[k].open, c[k].close);
    } else {
      top = Math.max(c[k].high, c[o].high);
      bottom = c[k].low;
      if (top - bottom > RULES.maxObATR * a) bottom = Math.min(c[k].open, c[k].close);
    }
    if (top - bottom < 0.05 * a) return;

    let displacement = false;
    for (let j = o + 1; j <= breakIndex; j++) {
      const body = dir === 'bull' ? c[j].close - c[j].open : c[j].open - c[j].close;
      if (body >= RULES.displacementATR * atr[j - 1]) {
        displacement = true;
        break;
      }
    }
    const fvg = fvgsAll.some((f) => f.dir === dir && f.index > o && f.index <= breakIndex);
    // Did the origin run an older swing and reclaim it within three candles?
    const reclaimEnd = Math.min(o + 2, breakIndex);
    const sweep = swings.some((s) => {
      if (s.index >= o || s.index < o - 80) return false;
      if (dir === 'bull') {
        if (s.kind !== 'low' || s.price <= c[o].low) return false;
        for (let j = o; j <= reclaimEnd; j++) if (c[j].close > s.price) return true;
      } else {
        if (s.kind !== 'high' || s.price >= c[o].high) return false;
        for (let j = o; j <= reclaimEnd; j++) if (c[j].close < s.price) return true;
      }
      return false;
    });

    const id = `ob-${dir}-${c[k].time}`;
    if (obMap.has(id)) return;
    obMap.set(id, {
      id,
      dir,
      top,
      bottom,
      time: c[k].time,
      createdTime: c[breakIndex].time,
      origin,
      mitigated: false,
      factors: { displacement, fvg, sweep, goodLocation: false, fresh: true },
      score: 0,
      index: k,
      createdIndex: breakIndex,
      mitigatedIndex: -1,
      invalid: false,
      invalidIndex: -1,
    });
  };

  for (let i = 0; i < n; i++) {
    while (sp < swings.length && swings[sp].confirm <= i) {
      const s = swings[sp++];
      if (s.kind === 'high') lastHigh = { ...s, broken: false };
      else lastLow = { ...s, broken: false };
    }
    if (lastHigh && !lastHigh.broken && c[i].close > lastHigh.price) {
      const type = trend === 'bear' ? 'CHoCH' : 'BOS';
      trend = 'bull';
      lastHigh.broken = true;
      events.push({
        type,
        dir: 'bull',
        price: lastHigh.price,
        fromTime: c[lastHigh.index].time,
        time: c[i].time,
        index: i,
      });
      buildOB('bull', lastHigh.index, i, type);
    }
    if (lastLow && !lastLow.broken && c[i].close < lastLow.price) {
      const type = trend === 'bull' ? 'CHoCH' : 'BOS';
      trend = 'bear';
      lastLow.broken = true;
      events.push({
        type,
        dir: 'bear',
        price: lastLow.price,
        fromTime: c[lastLow.index].time,
        time: c[i].time,
        index: i,
      });
      buildOB('bear', lastLow.index, i, type);
    }
  }

  // ---- Mitigation ----------------------------------------------------------
  for (const ob of obMap.values()) {
    for (let j = ob.createdIndex + 1; j < n; j++) {
      if (ob.dir === 'bull') {
        if (!ob.mitigated && c[j].low <= ob.top) {
          ob.mitigated = true;
          ob.mitigatedIndex = j;
          ob.mitigatedTime = c[j].time;
        }
        if (c[j].close < ob.bottom) {
          ob.invalid = true;
          ob.invalidIndex = j;
          break;
        }
      } else {
        if (!ob.mitigated && c[j].high >= ob.bottom) {
          ob.mitigated = true;
          ob.mitigatedIndex = j;
          ob.mitigatedTime = c[j].time;
        }
        if (c[j].close > ob.top) {
          ob.invalid = true;
          ob.invalidIndex = j;
          break;
        }
      }
    }
  }

  const fvgs: FVG[] = [];
  for (const f of fvgsAll) {
    let filled = false;
    for (let j = f.createdIndex + 1; j < n; j++) {
      if (f.dir === 'bull') {
        if (c[j].low <= f.top) f.mitigated = true;
        if (c[j].low <= f.bottom) {
          filled = true;
          break;
        }
      } else {
        if (c[j].high >= f.bottom) f.mitigated = true;
        if (c[j].high >= f.top) {
          filled = true;
          break;
        }
      }
    }
    if (!filled) fvgs.push({ id: f.id, dir: f.dir, top: f.top, bottom: f.bottom, time: f.time, mitigated: f.mitigated });
  }

  // ---- Dealing range (premium / discount) ---------------------------------
  let range: DealingRange | null = null;
  {
    const major = findSwings(c, len * RULES.majorMult);
    const mh = [...major].reverse().find((s) => s.kind === 'high');
    const ml = [...major].reverse().find((s) => s.kind === 'low');
    const start = mh && ml ? Math.min(mh.index, ml.index) : Math.max(0, n - 200);
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = start; i < n; i++) {
      if (c[i].high > hi) hi = c[i].high;
      if (c[i].low < lo) lo = c[i].low;
    }
    if (hi > lo) range = { high: hi, low: lo, eq: (hi + lo) / 2, fromTime: c[start].time };
  }

  // ---- Score order blocks --------------------------------------------------
  const validObs = [...obMap.values()].filter((o) => !o.invalid);
  for (const ob of validObs) {
    const mid = (ob.top + ob.bottom) / 2;
    ob.factors.goodLocation = range ? (ob.dir === 'bull' ? mid < range.eq : mid > range.eq) : false;
    ob.factors.fresh = !ob.mitigated;
    const f = ob.factors;
    ob.score = [f.displacement, f.fvg, f.sweep, f.goodLocation, f.fresh].filter(Boolean).length;
  }
  validObs.sort((a, b) => b.createdIndex - a.createdIndex);
  const freshObs = validObs.filter((o) => !o.mitigated).slice(0, 10);
  const usedObs = validObs.filter((o) => o.mitigated && o.createdIndex > n - 400).slice(0, 4);
  const outObs = [...freshObs, ...usedObs];
  const inducements = findInducements(c, outObs);

  // ---- Liquidity -----------------------------------------------------------
  const liquidity: LiquidityLevel[] = [];
  const tol = RULES.equalTolATR * atrNow;
  const recent = swings.filter((s) => s.index > n - 700);
  const highs = recent.filter((s) => s.kind === 'high');
  const lows = recent.filter((s) => s.kind === 'low');

  const rangeMax = (from: number, to: number) => {
    let m = -Infinity;
    for (let i = from; i <= to; i++) if (c[i].high > m) m = c[i].high;
    return m;
  };
  const rangeMin = (from: number, to: number) => {
    let m = Infinity;
    for (let i = from; i <= to; i++) if (c[i].low < m) m = c[i].low;
    return m;
  };

  for (let i = 0; i < highs.length; i++) {
    for (let j = i + 1; j < Math.min(highs.length, i + 7); j++) {
      const a = highs[i];
      const b = highs[j];
      const level = Math.max(a.price, b.price);
      if (Math.abs(a.price - b.price) > tol) continue;
      if (sufHigh[b.index + 1] > level) continue;
      if (rangeMax(a.index + 1, b.index - 1) > level) continue;
      liquidity.push({ id: `eqh-${c[a.index].time}-${c[b.index].time}`, side: 'buy', kind: 'EQH', price: level, fromTime: c[a.index].time, swept: false });
    }
  }
  for (let i = 0; i < lows.length; i++) {
    for (let j = i + 1; j < Math.min(lows.length, i + 7); j++) {
      const a = lows[i];
      const b = lows[j];
      const level = Math.min(a.price, b.price);
      if (Math.abs(a.price - b.price) > tol) continue;
      if (sufLow[b.index + 1] < level) continue;
      if (rangeMin(a.index + 1, b.index - 1) < level) continue;
      liquidity.push({ id: `eql-${c[a.index].time}-${c[b.index].time}`, side: 'sell', kind: 'EQL', price: level, fromTime: c[a.index].time, swept: false });
    }
  }
  const near = (p: number) => liquidity.some((l) => Math.abs(l.price - p) <= tol);
  const openHighs = highs.filter((s) => sufHigh[s.index + 1] <= s.price).sort((a, b) => a.price - b.price);
  const openLows = lows.filter((s) => sufLow[s.index + 1] >= s.price).sort((a, b) => b.price - a.price);
  for (const s of openHighs.slice(0, 3)) {
    if (!near(s.price)) liquidity.push({ id: `sh-${c[s.index].time}`, side: 'buy', kind: 'SWING', price: s.price, fromTime: c[s.index].time, swept: false });
  }
  for (const s of openLows.slice(0, 3)) {
    if (!near(s.price)) liquidity.push({ id: `sl-${c[s.index].time}`, side: 'sell', kind: 'SWING', price: s.price, fromTime: c[s.index].time, swept: false });
  }

  // Previous day / previous week highs and lows, and the current opens.
  const levels: KeyLevel[] = [];
  let nyo: NyoLevel | null = null;
  if (TF_SECONDS[ctx.tf] < 86400) {
    const d = periods(c, dayOf);
    if (d) {
      levels.push({ kind: 'DO', price: c[d.curFirst].open, fromTime: c[d.curFirst].time });
      if (d.complete) {
        liquidity.push({ id: `pdh-${d.key}`, side: 'buy', kind: 'PDH', price: d.high, fromTime: c[d.first].time, swept: d.curHigh > d.high });
        liquidity.push({ id: `pdl-${d.key}`, side: 'sell', kind: 'PDL', price: d.low, fromTime: c[d.first].time, swept: d.curLow < d.low });
      }
    }
    nyo = findNewYorkMidnightOpen(c);
    if (nyo) levels.push({ kind: 'NYO', price: nyo.price, fromTime: nyo.fromTime });
  }
  {
    const w = periods(c, weekOf);
    if (w) {
      levels.push({ kind: 'WO', price: c[w.curFirst].open, fromTime: c[w.curFirst].time });
      if (w.complete) {
        liquidity.push({ id: `pwh-${w.key}`, side: 'buy', kind: 'PWH', price: w.high, fromTime: c[w.first].time, swept: w.curHigh > w.high });
        liquidity.push({ id: `pwl-${w.key}`, side: 'sell', kind: 'PWL', price: w.low, fromTime: c[w.first].time, swept: w.curLow < w.low });
      }
    }
  }
  // Round numbers around price.
  {
    const want = RULES.roundStepATR * atrNow;
    let step = 10 ** Math.floor(Math.log10(want));
    for (const m of [1, 2, 5, 10]) {
      if (step * m >= want) {
        step *= m;
        break;
      }
    }
    const base = Math.floor(price / step) * step;
    for (const k of [-1, 0, 1, 2]) levels.push({ kind: 'ROUND', price: base + k * step, fromTime: c[0].time });
  }

  // ---- Sessions (intraday only) ----------------------------------------------
  const sessions: SessionBox[] = [];
  if (TF_SECONDS[ctx.tf] <= 3600) {
    const open = new Map<string, SessionBox>();
    const since = c[n - 1].time - 3 * 86400;
    for (let i = Math.max(0, n - 1500); i < n; i++) {
      if (c[i].time < since) continue;
      for (const s of SESSIONS) {
        if (!inSession(s, c[i].time)) continue;
        const key = `${sessionDay(s, c[i].time)}-${s.name}`;
        const box = open.get(key);
        if (!box) {
          open.set(key, { name: s.name, start: c[i].time, end: c[i].time, high: c[i].high, low: c[i].low });
        } else {
          box.end = c[i].time;
          box.high = Math.max(box.high, c[i].high);
          box.low = Math.min(box.low, c[i].low);
        }
      }
    }
    sessions.push(...open.values());
  }

  // ---- Asian range + Judas swing (intraday only) -------------------------------
  let asiaRead: AsiaRead = { asia: null, judas: null };
  const intraday = TF_SECONDS[ctx.tf] <= 3600;
  if (intraday) {
    const asiaHours = sessionRule('asia');
    asiaRead = findJudas(c, {
      asiaFrom: asiaHours.from,
      asiaTo: asiaHours.to,
      untilHour: openHourUtc(sessionRule('newyork'), c[n - 1].time),
      reclaimBars: Math.max(3, Math.ceil((RULES.judasReclaimMin * 60) / TF_SECONDS[ctx.tf])),
    });
  }

  // ---- Breaker blocks ---------------------------------------------------------
  const breakers: Breaker[] = [];
  for (const ob of obMap.values()) {
    if (!ob.invalid || ob.invalidIndex < n - 300) continue;
    const dir: Dir = ob.dir === 'bull' ? 'bear' : 'bull';
    let alive = true;
    for (let j = ob.invalidIndex + 1; j < n; j++) {
      if (dir === 'bear' ? c[j].close > ob.top : c[j].close < ob.bottom) {
        alive = false;
        break;
      }
    }
    if (alive) breakers.push({ id: `brk-${ob.id}`, dir, top: ob.top, bottom: ob.bottom, time: ob.time, flippedTime: c[ob.invalidIndex].time });
  }
  breakers.sort((a, b) => b.flippedTime - a.flippedTime);

  // ---- Sweeps (wick through a swing, close back inside) -------------------
  const sweeps: Sweep[] = [];
  for (const s of swings) {
    if (s.index < n - 700) continue;
    if (s.kind === 'high') {
      if (sufHigh[Math.min(n, s.confirm)] <= s.price) continue;
      for (let j = s.confirm; j < n; j++) {
        if (c[j].high > s.price) {
          if (c[j].close < s.price) sweeps.push({ time: c[j].time, price: c[j].high, side: 'buy' });
          break;
        }
      }
    } else {
      if (sufLow[Math.min(n, s.confirm)] >= s.price) continue;
      for (let j = s.confirm; j < n; j++) {
        if (c[j].low < s.price) {
          if (c[j].close > s.price) sweeps.push({ time: c[j].time, price: c[j].low, side: 'sell' });
          break;
        }
      }
    }
  }
  sweeps.sort((a, b) => a.time - b.time);
  const seenSweep = new Set<string>();
  const outSweeps = sweeps.filter((s) => {
    const k = `${s.time}-${s.side}`;
    if (seenSweep.has(k)) return false;
    seenSweep.add(k);
    return true;
  });

  // ---- Swing labels --------------------------------------------------------
  const outSwings: Swing[] = [];
  let prevH: number | null = null;
  let prevL: number | null = null;
  for (const s of swings) {
    let label: Swing['label'];
    if (s.kind === 'high') {
      label = prevH === null ? 'H' : s.price > prevH ? 'HH' : 'LH';
      prevH = s.price;
    } else {
      label = prevL === null ? 'L' : s.price > prevL ? 'HL' : 'LL';
      prevL = s.price;
    }
    outSwings.push({ time: c[s.index].time, price: s.price, kind: s.kind, label });
  }

  // ---- Setup candidate -----------------------------------------------------
  let ote: OteZone | null = null;
  if (range && trend !== 'neutral') {
    const span = range.high - range.low;
    const [a, b] = RULES.ote;
    ote =
      trend === 'bull'
        ? { dir: 'bull', top: range.high - a * span, bottom: range.high - b * span, fromTime: range.fromTime }
        : { dir: 'bear', top: range.low + b * span, bottom: range.low + a * span, fromTime: range.fromTime };
  }

  const peerSpec = smtPeerFor(ctx.symbol);
  const smt = peerSpec && ctx.peerCandles?.length ? findSmtDivergence(c, ctx.peerCandles, peerSpec, TF_SECONDS[ctx.tf], len) : null;

  let setup: Setup | null = null;
  let setupNote: NoteCode = '';
  if (trend === 'neutral') {
    setupNote = 'no_structure';
  } else {
    const dir: Dir = trend;
    const usable = validObs.filter(
      (o) =>
        o.dir === dir &&
        (!o.mitigated || o.mitigatedIndex >= n - 3) &&
        (dir === 'bull' ? o.bottom < price : o.top > price) &&
        Math.abs(price - (dir === 'bull' ? o.top : o.bottom)) <= RULES.maxSetupDistanceATR * atrNow,
    );
    const good = usable.filter((o) => o.score >= RULES.minSetupScore);
    // Nearest qualifying zone to price.
    good.sort((a, b) => (dir === 'bull' ? b.top - a.top : a.bottom - b.bottom));
    const ob = good[0];
    if (!ob) {
      setupNote = usable.length ? 'weak_zones' : 'no_zone';
    } else {
      const entry = dir === 'bull' ? ob.top : ob.bottom;
      const stop = dir === 'bull' ? ob.bottom - RULES.stopBufferATR * atrNow : ob.top + RULES.stopBufferATR * atrNow;
      const risk = Math.abs(entry - stop);
      const pools = liquidity
        .filter((l) => !l.swept && (dir === 'bull' ? l.side === 'buy' && l.price > entry : l.side === 'sell' && l.price < entry))
        .sort((a, b) => Math.abs(a.price - entry) - Math.abs(b.price - entry));
      const pool = pools.find((l) => Math.abs(l.price - entry) / risk >= RULES.minRR);
      let target: number;
      let targetKind: TargetKind;
      if (pool) {
        target = pool.price;
        targetKind = pool.kind;
      } else if (range && Math.abs((dir === 'bull' ? range.high : range.low) - entry) / risk >= RULES.minRR) {
        target = dir === 'bull' ? range.high : range.low;
        targetKind = 'RANGE';
      } else {
        target = dir === 'bull' ? entry + 2 * risk : entry - 2 * risk;
        targetKind = 'FIXED';
      }
      const checks: SetupCheck[] = [
        { key: 'structure', ok: true },
        ...(ctx.htf ? [{ key: 'htf' as const, ok: ctx.htfTrend === dir }] : []),
        { key: 'location', ok: ob.factors.goodLocation },
        { key: 'displacement', ok: ob.factors.displacement },
        { key: 'fvg', ok: ob.factors.fvg },
        { key: 'sweep', ok: ob.factors.sweep },
        { key: 'fresh', ok: ob.factors.fresh },
        // Judged at the close of the last candle, i.e. now.
        ...(intraday ? [{ key: 'killzone' as const, ok: isKillzone(c[n - 1].time + TF_SECONDS[ctx.tf]) }] : []),
        // Only on days that have a Judas swing; no swing is not a mark against the setup.
        ...(asiaRead.judas ? [{ key: 'judas' as const, ok: asiaRead.judas.dir === dir }] : []),
        ...(intraday && nyo ? [{ key: 'nyo' as const, ok: isAlignedWithNyo(dir, entry, nyo.price) }] : []),
        { key: 'inducement' as const, ok: isInducementSweptForOb(inducements, ob.id) },
        ...(smt ? [{ key: 'smt' as const, ok: smt.dir === dir }] : []),
      ];
      const { grade } = scoreChecks(checks, ctx.checkWeights);
      setup = {
        dir,
        obId: ob.id,
        zoneTop: ob.top,
        zoneBottom: ob.bottom,
        entry,
        stop,
        target,
        targetKind,
        rr: Math.abs(target - entry) / risk,
        grade,
        checks,
        tapped: ob.mitigated,
      };
    }
  }

  return {
    symbol: ctx.symbol,
    tf: ctx.tf,
    trend,
    htf: ctx.htf ?? null,
    htfTrend: ctx.htfTrend ?? null,
    atr: atrNow,
    lastClose: price,
    lastTime: c[n - 1].time,
    swings: outSwings.slice(-60),
    events: events.slice(-40).map(({ index: _i, ...e }) => e),
    orderBlocks: outObs.map(({ index: _a, createdIndex: _b, mitigatedIndex: _c, invalid: _d, invalidIndex: _e, ...o }) => o),
    breakers: breakers.slice(0, 4),
    fvgs: fvgs.slice(-10),
    liquidity,
    inducements,
    sweeps: outSweeps.slice(-12),
    range,
    ote,
    sessions: sessions.slice(-9),
    asia: asiaRead.asia,
    judas: asiaRead.judas,
    smt,
    levels,
    setup,
    setupNote,
  };
}

import type { Candle, JudasSwing, SessionBox } from '../types.js';

export interface JudasRules {
  /** Asian session in UTC hours [from, to) */
  asiaFrom: number;
  asiaTo: number;
  /** the false move must start before this UTC hour */
  untilHour: number;
  /** candles allowed between the first break and the close back inside */
  reclaimBars: number;
}

export interface AsiaRead {
  asia: SessionBox | null;
  judas: JudasSwing | null;
}

const DAY = 86400;
const HOUR = 3600;
/** fewer Asian candles than this is not a range worth trading against */
const MIN_ASIA_CANDLES = 3;

/**
 * Today's Asian range and, once it is finished, the first false break of it.
 * A break that is not reclaimed in time is a real breakout, not a Judas swing.
 */
export function findJudas(c: Candle[], rules: JudasRules): AsiaRead {
  const n = c.length;
  if (!n) return { asia: null, judas: null };

  const dayStart = Math.floor(c[n - 1].time / DAY) * DAY;
  const asiaStart = dayStart + rules.asiaFrom * HOUR;
  const asiaEnd = dayStart + rules.asiaTo * HOUR;
  const windowEnd = dayStart + rules.untilHour * HOUR;

  let first = n;
  while (first > 0 && c[first - 1].time >= asiaStart) first--;

  let after = first;
  let high = -Infinity;
  let low = Infinity;
  while (after < n && c[after].time < asiaEnd) {
    high = Math.max(high, c[after].high);
    low = Math.min(low, c[after].low);
    after++;
  }
  // No range until the session is over: a forming range would repaint.
  if (after - first < MIN_ASIA_CANDLES || after >= n) return { asia: null, judas: null };

  const asia: SessionBox = { name: 'asia', start: c[first].time, end: c[after - 1].time, high, low };

  let breach = -1;
  let side: JudasSwing['side'] = 'high';
  for (let j = after; j < n && c[j].time < windowEnd; j++) {
    const up = c[j].high - high;
    const down = low - c[j].low;
    if (up <= 0 && down <= 0) continue;
    breach = j;
    side = up >= down ? 'high' : 'low';
    break;
  }
  if (breach < 0) return { asia, judas: null };

  const level = side === 'high' ? high : low;
  let extreme = level;
  let reclaim = -1;
  for (let k = breach; k < Math.min(n, breach + rules.reclaimBars); k++) {
    extreme = side === 'high' ? Math.max(extreme, c[k].high) : Math.min(extreme, c[k].low);
    if (side === 'high' ? c[k].close < level : c[k].close > level) {
      reclaim = k;
      break;
    }
  }
  if (reclaim < 0) return { asia, judas: null };

  // A later close beyond the false move's extreme cancels the idea.
  for (let m = reclaim + 1; m < n; m++) {
    if (side === 'high' ? c[m].close > extreme : c[m].close < extreme) return { asia, judas: null };
  }

  return { asia, judas: { dir: side === 'high' ? 'bear' : 'bull', side, level, extreme, time: c[reclaim].time } };
}

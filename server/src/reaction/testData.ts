import type { Candle, TouchFeatures, ZoneTouch } from '../types.js';

const FEATURES: TouchFeatures = {
  htf: 'none',
  location: 'none',
  session: 'london',
  touchNo: 'first',
  obScore: 'na',
  adr: 'na',
  confluence: 'c0',
};

export function touch(over: Omit<Partial<ZoneTouch>, 'features'> & { react?: boolean; features?: Partial<TouchFeatures> }, time = 0): ZoneTouch {
  const { react = false, features, ...rest } = over;
  return {
    time,
    group: 'ob',
    kind: 'OB',
    side: 'support',
    outcome: react ? 'react' : 'fail',
    reactedTwo: false,
    sweepReverse: false,
    penetration: 0.4,
    mfeAtr: react ? 2 : 0.3,
    barsToReact: react ? 3 : null,
    ...rest,
    features: { ...FEATURES, ...features },
  };
}

export function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}


/** Wavy random walk of M15 candles that produces swing structure. */
export function makeCandles(n: number, seed = 5): Candle[] {
  const rand = lcg(seed);
  const out: Candle[] = [];
  let price = 2600;
  for (let i = 0; i < n; i++) {
    const open = price;
    const wave = Math.sin(i / 14) * 2.2 + Math.sin(i / 55) * 4;
    price = open + wave * 0.35 + (rand() - 0.5) * 5;
    const high = Math.max(open, price) + rand() * 2.5;
    const low = Math.min(open, price) - rand() * 2.5;
    out.push({ time: 1_700_000_000 + i * 900, open, high, low, close: price });
  }
  return out;
}


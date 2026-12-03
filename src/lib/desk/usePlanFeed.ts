'use client';

import { useMemo, useRef, useState } from 'react';
import type { Candle, TF } from './types';
import { useFeed, type FeedHandlers } from './useFeed';

/**
 * Second live feed for the locked plan timeframe: its analysis (setup) and closed candles
 * (for confirmation entries), independent of the timeframe the chart shows.
 */
export function usePlanFeed(symbol: string, tf: TF, enabled: boolean) {
  const [closed, setClosed] = useState<Candle[]>([]);
  const all = useRef<Candle[]>([]);
  const handlers = useRef<FeedHandlers | null>({
    onSnapshot(list) {
      all.current = list.slice();
      setClosed(list.slice(0, -1));
    },
    onTick(k) {
      const a = all.current;
      const last = a[a.length - 1];
      if (last && k.time === last.time) {
        all.current = [...a.slice(0, -1), k];
      } else if (!last || k.time > last.time) {
        all.current = [...a, k];
        setClosed(all.current.slice(0, -1));
      }
    },
  });
  const feed = useFeed(symbol, tf, handlers, enabled);
  return useMemo(
    () => ({ analysis: enabled ? feed.analysis : null, closed: enabled ? closed : [] }),
    [enabled, feed.analysis, closed],
  );
}

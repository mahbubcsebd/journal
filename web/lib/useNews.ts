"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./format";
import type { NewsResponse } from "./types";

/** Current unix time in seconds, re-rendered every `intervalMs` so countdowns stay live. */
export function useNowSec(intervalMs = 15_000) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const timer = setInterval(onChange, intervalMs);
      return () => clearInterval(timer);
    },
    [intervalMs],
  );
  // Snapped to the interval so the snapshot is stable between ticks. The clock is not read
  // while prerendering (server snapshot 0); nothing time-based is drawn before news has loaded.
  const getNow = useCallback(() => (Math.floor(Date.now() / intervalMs) * intervalMs) / 1000, [intervalMs]);
  return useSyncExternalStore(subscribe, getNow, serverNow);
}

const serverNow = () => 0;

export function useNews(symbol: string) {
  const [data, setData] = useState<NewsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [dismissedId, setDismissedId] = useState<string | null>(null);

  const fetchNews = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api<NewsResponse>(`/api/news?symbol=${encodeURIComponent(symbol)}`);
      setData(res);
    } catch (err) {
      console.warn("Failed to fetch news:", err);
    } finally {
      setLoading(false);
    }
  }, [symbol]);

  useEffect(() => {
    fetchNews();
    const interval = setInterval(fetchNews, 60_000); // refresh every 60s
    return () => clearInterval(interval);
  }, [fetchNews]);

  const dismiss = (id: string) => {
    setDismissedId(id);
  };

  const activeAlert = data?.alert && data.alert.event.id !== dismissedId ? data.alert : null;

  return {
    news: data,
    loading,
    activeAlert,
    dismiss,
    refresh: fetchNews,
  };
}


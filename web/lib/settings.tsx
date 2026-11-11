"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { DICT, type Lang } from "./i18n";
import type { TF } from "./types";

export interface Layers {
  blocks: boolean;
  structure: boolean;
  liquidity: boolean;
  fvg: boolean;
  range: boolean;
  sessions: boolean;
  levels: boolean;
  ote: boolean;
  breakers: boolean;
  swings: boolean;
}

export const SIMPLE_LAYERS: Layers = {
  blocks: true,
  structure: true,
  liquidity: true,
  fvg: false,
  range: false,
  sessions: false,
  levels: false,
  ote: false,
  breakers: false,
  swings: false,
};

export const PRO_LAYERS: Layers = {
  blocks: true,
  structure: true,
  liquidity: true,
  fvg: true,
  range: true,
  sessions: true,
  levels: true,
  ote: false,
  breakers: false,
  swings: false,
};

export interface Settings {
  lang: Lang;
  mode: "simple" | "pro";
  layers: Layers;
  minScore: number;
  symbol: string;
  tf: TF;
  /** show a higher-timeframe chart next to the main one */
  split: boolean;
  /** chosen higher timeframe; null = the default for the main timeframe */
  splitTf: TF | null;
  localTime: boolean;
  alertToast: boolean;
  alertNotify: boolean;
  alertSound: boolean;
  balance: number;
  riskPct: number;
  maxTrades: number;
  maxLossR: number;
}

const DEFAULTS: Settings = {
  lang: "en",
  mode: "simple",
  layers: SIMPLE_LAYERS,
  minScore: 3,
  symbol: "XAUUSD",
  tf: "M15",
  split: false,
  splitTf: null,
  localTime: true,
  alertToast: true,
  alertNotify: false,
  alertSound: false,
  balance: 1000,
  riskPct: 1,
  maxTrades: 3,
  maxLossR: 2,
};

const KEY = "smc-desk-settings-v1";

interface Ctx {
  s: Settings;
  set(patch: Partial<Settings>): void;
}

const SettingsContext = createContext<Ctx>({ s: DEFAULTS, set: () => {} });

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [s, setS] = useState<Settings>(DEFAULTS);

  // Saved choices are applied after mount so server and first client render match.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (saved) setS((cur) => ({ ...cur, ...saved, layers: { ...cur.layers, ...saved.layers } }));
    } catch {
      // Storage blocked or corrupt: keep defaults.
    }
  }, []);

  const set = useCallback((patch: Partial<Settings>) => {
    setS((cur) => {
      const next = { ...cur, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Not persisted; still applies for this visit.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = s.lang;
  }, [s.lang]);

  const value = useMemo(() => ({ s, set }), [s, set]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);

export type T = (key: string, params?: Record<string, string | number>) => string;

/** Translate a key; `{name}` placeholders are filled from params. */
export function useT(): T {
  const { s } = useSettings();
  return useCallback(
    (key, params) => {
      let text = DICT[s.lang][key] ?? DICT.en[key] ?? key;
      if (params) for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
      return text;
    },
    [s.lang],
  );
}

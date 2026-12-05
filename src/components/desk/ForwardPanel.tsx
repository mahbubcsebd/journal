"use client";

import { useCallback, useEffect, useState } from "react";
import { api, fmtR, fmtTime } from "@/lib/desk/format";
import { useSettings, useT } from "@/lib/desk/settings";
import type { ForwardReport } from "@/lib/desk/types";
import { Combobox } from "@/components/ui/combobox";
import { Tag } from "./Chips";
import { Stat } from "./ui";

/** The London breakout is the one edge that survived the robustness run; only these hold. */
const SYMBOLS = ["XAUUSD", "EURUSD"] as const;
/** Backtest expectation (2R) from the 2026-12-05 robustness run, to compare the live number against. */
const EXPECTED: Record<string, { win: number; pf: number }> = {
  XAUUSD: { win: 0.6, pf: 2.3 },
  EURUSD: { win: 0.43, pf: 1.35 },
};
const MIN_RELIABLE = 30;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export default function ForwardPanel() {
  const t = useT();
  const { s: cfg } = useSettings();
  const [symbol, setSymbol] = useState<string>("XAUUSD");
  const [data, setData] = useState<ForwardReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((sym: string) => {
    api<ForwardReport>(`/api/forward?symbol=${encodeURIComponent(sym)}&tf=M15`)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => {
        setData(null);
        setError(e instanceof Error ? e.message : String(e));
      });
  }, []);

  useEffect(() => {
    load(symbol);
  }, [symbol, load]);

  // Derive loading from state so we never call setState synchronously in the effect.
  const ready = data?.symbol === symbol;
  const loading = !ready && !error;
  const s = ready ? data.result.stats : undefined;
  const expected = EXPECTED[symbol];
  const trades = ready ? data.result.trades : [];
  const recent = [...trades].slice(-8).reverse();

  return (
    <section className="rounded-lg border border-line bg-hull p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[14px] font-semibold text-ink">{t("fwd.title")}</h2>
        <Tag tone="gold">{t("fwd.paper")}</Tag>
        <div className="ml-auto flex items-center gap-2">
          <Combobox size="sm" value={symbol} onValueChange={setSymbol} options={SYMBOLS.map((x) => ({ value: x, label: x }))} />
        </div>
      </div>

      <p className="mb-3 max-w-[70ch] text-[13px] text-mute">{t("fwd.intro")}</p>

      {loading && <p className="text-[13px] text-mute">{t("fwd.loading")}</p>}
      {error && <p className="text-[13px] text-coral">{t("fwd.error", { error })}</p>}

      {data && s && (
        <>
          <p className="mb-2 text-[12px] text-mute">
            {t("fwd.since", { date: fmtTime(data.since, cfg.localTime), spread: String(data.spread) })}
            {" · "}
            {t("fwd.window", { from: fmtTime(data.from, cfg.localTime), to: fmtTime(data.to, cfg.localTime) })}
          </p>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={t("fwd.trades")} value={String(s.trades)} />
            <Stat label={t("fwd.win")} value={pct(s.winRate)} tone={s.trades >= MIN_RELIABLE ? (s.winRate >= 0.4 ? "good" : "bad") : undefined} />
            <Stat label={t("fwd.totalR")} value={fmtR(s.totalR)} tone={s.totalR > 0 ? "good" : s.totalR < 0 ? "bad" : undefined} />
            <Stat label={t("fwd.pf")} value={s.profitFactor === null ? "–" : s.profitFactor.toFixed(2)} tone={s.profitFactor !== null ? (s.profitFactor >= 1 ? "good" : "bad") : undefined} />
          </dl>

          {expected && (
            <p className="mt-3 text-[12px] text-mute">
              {t("fwd.expected", { win: pct(expected.win), pf: expected.pf.toFixed(2) })}
            </p>
          )}

          {s.trades < MIN_RELIABLE && <p className="mt-1 text-[12px] text-gold">{t("fwd.small", { n: s.trades })}</p>}

          {recent.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-1.5 text-[12px] font-semibold text-mute">{t("fwd.recent")}</h3>
              <ul className="space-y-1 text-[13px] tabular-nums">
                {recent.map((r) => (
                  <li key={r.entryTime} className="flex items-center gap-2">
                    <span className="text-mute">{fmtTime(r.entryTime, cfg.localTime)}</span>
                    <span className={r.dir === "bull" ? "text-jade" : "text-coral"}>{r.dir === "bull" ? "▲" : "▼"}</span>
                    <span className={`ml-auto ${r.resultR > 0 ? "text-jade" : r.resultR < 0 ? "text-coral" : "text-mute"}`}>{fmtR(r.resultR)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {s.trades === 0 && <p className="mt-2 text-[13px] text-mute">{t("fwd.none")}</p>}
        </>
      )}
    </section>
  );
}

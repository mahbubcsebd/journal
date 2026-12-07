"use client";

import { useEffect, useState } from "react";
import { api, fmtR, fmtTime } from "@/lib/desk/format";
import { useSettings, useT } from "@/lib/desk/settings";
import type { SwingForwardReport } from "@/lib/desk/types";
import { Combobox } from "@/components/ui/combobox";
import { Tag } from "./Chips";
import { Stat } from "./ui";

/** The swing Donchian breakout survived ONLY on XAUUSD — gold only, and even then regime-dependent. */
const SYMBOL = "XAUUSD";
const TFS = ["H4", "D1"] as const;
const LOOKBACK = 20;
const TARGET_R = 2;
/** Backtest expectation (lookback 20, 2R, stop mid) from the 2026-12-07 swing run, to compare against. */
const EXPECTED: Record<string, { win: number; pf: number }> = {
  H4: { win: 0.39, pf: 1.25 },
  D1: { win: 0.44, pf: 1.58 },
};
const MIN_RELIABLE = 30;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export default function SwingForwardPanel() {
  const t = useT();
  const { s: cfg } = useSettings();
  const [tf, setTf] = useState<string>("H4");
  const [data, setData] = useState<SwingForwardReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<SwingForwardReport>(`/api/forward/swing?symbol=${SYMBOL}&tf=${tf}&lookback=${LOOKBACK}&targetR=${TARGET_R}&stopMode=mid`)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => {
        setData(null);
        setError(e instanceof Error ? e.message : String(e));
      });
  }, [tf]);

  // Derive loading from state so we never call setState synchronously in the effect.
  const ready = data?.tf === tf;
  const loading = !ready && !error;
  const s = ready ? data.result.stats : undefined;
  const expected = EXPECTED[tf];
  const trades = ready ? data.result.trades : [];
  const recent = [...trades].slice(-8).reverse();

  return (
    <section className="rounded-lg border border-line bg-hull p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[14px] font-semibold text-ink">{t("swf.title")}</h2>
        <Tag tone="gold">{t("fwd.paper")}</Tag>
        <Tag tone="mute">{t("swf.research")}</Tag>
        <div className="ml-auto flex items-center gap-2">
          <Combobox size="sm" value={tf} onValueChange={setTf} options={TFS.map((x) => ({ value: x, label: x }))} />
        </div>
      </div>

      <p className="mb-2 max-w-[70ch] text-[13px] text-mute">{t("swf.intro")}</p>
      <p className="mb-3 max-w-[70ch] rounded-md border border-gold/40 bg-gold/10 px-3 py-2 text-[12px] text-ink">{t("swf.note")}</p>

      {loading && <p className="text-[13px] text-mute">{t("fwd.loading")}</p>}
      {error && <p className="text-[13px] text-coral">{t("fwd.error", { error })}</p>}

      {data && s && (
        <>
          <p className="mb-2 text-[12px] text-mute">
            {t("fwd.since", { date: fmtTime(data.since, cfg.localTime), spread: String(data.spread) })}
            {" · "}
            {t("fwd.window", { from: fmtTime(data.from, cfg.localTime), to: fmtTime(data.to, cfg.localTime) })}
            {" · "}
            {t("swf.config", { lookback: String(data.lookback), target: String(data.targetR) })}
          </p>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={t("fwd.trades")} value={String(s.trades)} />
            <Stat label={t("fwd.win")} value={pct(s.winRate)} tone={s.trades >= MIN_RELIABLE ? (s.winRate >= 0.3 ? "good" : "bad") : undefined} />
            <Stat label={t("fwd.totalR")} value={fmtR(s.totalR)} tone={s.totalR > 0 ? "good" : s.totalR < 0 ? "bad" : undefined} />
            <Stat label={t("fwd.pf")} value={s.profitFactor === null ? "–" : s.profitFactor.toFixed(2)} tone={s.profitFactor !== null ? (s.profitFactor >= 1 ? "good" : "bad") : undefined} />
          </dl>

          {expected && <p className="mt-3 text-[12px] text-mute">{t("fwd.expected", { win: pct(expected.win), pf: expected.pf.toFixed(2) })}</p>}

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

          {s.trades === 0 && <p className="mt-2 text-[13px] text-mute">{t("swf.none")}</p>}
        </>
      )}
    </section>
  );
}

"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { api, fmt, fmtR, lotSize } from "@/lib/format";
import { useSettings, useT } from "@/lib/settings";
import type { Emotion, JournalTrade, Setup, TF } from "@/lib/types";
import { useSymbolInfo } from "@/lib/useSymbolInfo";
import { inputClass, Modal, primaryClass } from "./ui";

export const EMOTIONS: Emotion[] = ["calm", "confident", "fomo", "revenge", "fear", "bored"];
const CHECKLIST = ["htf", "risk", "news", "calm"] as const;

interface Props {
  symbol: string;
  tf: TF;
  setup: Setup;
  chartImage?: string | null;
  onClose(): void;
  onSaved(): void;
}

/** Trades saved today and the R lost today, for the daily-limit warning. */
export function todayUsage(trades: JournalTrade[]) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = trades.filter((t) => t.createdAt * 1000 >= start.getTime() && t.status !== "cancelled");
  const lostR = today.reduce((sum, t) => sum + Math.max(0, -(t.resultR ?? 0)), 0);
  return { count: today.length, lostR };
}

export default function SaveTradeDialog({ symbol, tf, setup, chartImage, onClose, onSaved }: Props) {
  const t = useT();
  const { s } = useSettings();
  const [entry, setEntry] = useState(String(setup.entry));
  const [stop, setStop] = useState(String(setup.stop));
  const [target, setTarget] = useState(String(setup.target));
  const [emotion, setEmotion] = useState<Emotion>("calm");
  const [note, setNote] = useState("");
  const [attachImage, setAttachImage] = useState(Boolean(chartImage));
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [usage, setUsage] = useState<{ count: number; lostR: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ trades: JournalTrade[] }>("/api/journal")
      .then((r) => setUsage(todayUsage(r.trades)))
      .catch(() => setUsage(null));
  }, []);

  const allTicked = CHECKLIST.every((k) => ticks[k]);
  const overTrades = usage !== null && usage.count >= s.maxTrades;
  const overLoss = usage !== null && usage.lostR >= s.maxLossR;
  const symbolInfo = useSymbolInfo(symbol);
  const riskMoney = (s.balance * s.riskPct) / 100;
  const lot = lotSize(symbol, Number(entry), Number(stop), riskMoney, symbolInfo);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/journal", {
        method: "POST",
        body: JSON.stringify({
          symbol,
          tf,
          dir: setup.dir,
          grade: setup.grade,
          entry: Number(entry),
          stop: Number(stop),
          target: Number(target),
          emotion,
          note,
          ...(attachImage && chartImage ? { chartImage } : {}),
        }),
      });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={t(setup.dir === "bull" ? "save.title.buy" : "save.title.sell", { symbol })} onClose={onClose}>
      {(overTrades || overLoss) && (
        <p className="mb-4 rounded-md border border-coral px-3 py-2 text-[14px]">
          {overLoss ? t("save.overLoss", { r: fmtR(-usage!.lostR), max: s.maxLossR }) : t("save.overTrades", { n: usage!.count, max: s.maxTrades })}
        </p>
      )}

      <div className="grid grid-cols-3 gap-3">
        {(
          [
            ["row.entry", entry, setEntry],
            ["row.stop", stop, setStop],
            ["row.target", target, setTarget],
          ] as const
        ).map(([label, value, set]) => (
          <label key={label} className="text-[13px] text-mute">
            {t(label)}
            <input className={`${inputClass} mt-1 text-ink`} inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} />
          </label>
        ))}
      </div>

      <p className="mt-3 rounded-md bg-deck px-3 py-2 text-[13px] tabular-nums">
        {Math.abs(Number(entry) - Number(stop)) <= 0 || !Number.isFinite(Number(entry)) || !Number.isFinite(Number(stop))
          ? t("lot.invalidStop")
          : lot.lots > 0
            ? t("lot.line", { lots: lot.lots.toFixed(2), money: fmt(lot.loss, 2), limit: fmt(riskMoney, 2), pct: s.riskPct })
            : t("lot.tooSmall", { money: fmt(riskMoney, 2) })}
        {lot.lots > 0 && !lot.exact && <span className="text-mute"> {t("lot.approx")}</span>}
      </p>

      <fieldset className="mt-5">
        <legend className="mb-2 text-[13px] font-semibold text-mute">{t("save.checklist")}</legend>
        <div className="space-y-2">
          {CHECKLIST.map((k) => (
            <label key={k} className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[#57bfa4]"
                checked={Boolean(ticks[k])}
                onChange={(e) => setTicks((x) => ({ ...x, [k]: e.target.checked }))}
              />
              <span>{t(`save.check.${k}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="mt-5 block text-[13px] text-mute">
        {t("save.emotion")}
        <select className={`${inputClass} mt-1 text-ink`} value={emotion} onChange={(e) => setEmotion(e.target.value as Emotion)}>
          {EMOTIONS.map((e) => (
            <option key={e} value={e}>
              {t(`emotion.${e}`)}
            </option>
          ))}
        </select>
      </label>

      <label className="mt-4 block text-[13px] text-mute">
        {t("save.note")}
        <textarea className={`${inputClass} mt-1 text-ink`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>

      {chartImage && (
        <div className="mt-4">
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-mute">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#57bfa4]"
              checked={attachImage}
              onChange={(e) => setAttachImage(e.target.checked)}
            />
            <span>{t("journal.attachChart")}</span>
          </label>
          {attachImage && (
            <Image
              unoptimized
              src={chartImage}
              alt={t("journal.chartSnapshot")}
              width={280}
              height={158}
              className="mt-2 h-24 w-auto rounded border border-line object-cover"
            />
          )}
        </div>
      )}

      {error && <p className="mt-3 text-coral">{error}</p>}
      <div className="mt-5 flex items-center gap-3">
        <button type="button" className={primaryClass} disabled={!allTicked || busy} onClick={save}>
          {t("save.submit")}
        </button>
        {!allTicked && <span className="text-[13px] text-mute">{t("save.tickAll")}</span>}
      </div>
    </Modal>
  );
}

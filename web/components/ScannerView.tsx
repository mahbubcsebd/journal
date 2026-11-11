"use client";

import { useEffect, useState } from "react";
import { api, fmt } from "@/lib/format";
import { useT } from "@/lib/settings";
import type { ScanRow, TF } from "@/lib/types";

const TREND_COLOR = { bull: "text-jade", bear: "text-coral", neutral: "text-mute" } as const;

export default function ScannerView({ onOpen }: { onOpen(symbol: string, tf: TF): void }) {
  const t = useT();
  const [rows, setRows] = useState<ScanRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    const load = () =>
      api<{ rows: ScanRow[] }>("/api/scan")
        .then((r) => {
          if (!stop) {
            setRows(r.rows);
            setError(null);
          }
        })
        .catch((err) => !stop && setError((err as Error).message));
    load();
    const timer = setInterval(load, 30000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  // Best first: zone already reached, then by grade, then no setup.
  const sorted = rows && [...rows].sort((a, b) => rank(a) - rank(b));

  return (
    <div className="brief-scroll flex-1 overflow-y-auto px-4 py-6 lg:px-8">
      <div className="mx-auto max-w-[860px]">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("scan.title")}</h1>
        <p className="mt-1 max-w-[60ch] text-mute">{t("scan.lede")}</p>

        {error && <p className="mt-6 text-coral">{error}</p>}
        {!rows && !error && <p className="mt-6 text-mute">{t("state.loading")}</p>}

        {sorted && (
          <ul className="mt-6 divide-y divide-line border-y border-line">
            {sorted.map((r) => (
              <li key={`${r.symbol}-${r.tf}`}>
                <button
                  type="button"
                  onClick={() => onOpen(r.symbol, r.tf)}
                  className="grid w-full grid-cols-[5.5rem_1fr_auto] items-center gap-x-4 px-1 py-3 text-left hover:bg-hull sm:grid-cols-[7rem_5rem_1fr_auto]"
                >
                  <span>
                    <span className="font-semibold">{r.symbol}</span> <span className="text-mute">{r.tf}</span>
                  </span>
                  <span className={`hidden text-[13px] font-semibold sm:block ${TREND_COLOR[r.trend]}`}>{t(`trend.${r.trend}`)}</span>
                  {r.setup ? (
                    <span className="tabular-nums">
                      <span className={r.setup.dir === "bull" ? "text-jade" : "text-coral"}>{t(r.setup.dir === "bull" ? "scan.buy" : "scan.sell")}</span>{" "}
                      {fmt(r.setup.entry, r.digits)}
                      <span className="ml-2 text-[13px] text-mute">
                        {r.setup.tapped ? t("scan.reached") : t("blocks.away", { d: fmt(r.setup.distance, r.digits) })}
                      </span>
                    </span>
                  ) : (
                    <span className="text-mute">{t("scan.none")}</span>
                  )}
                  <span className="text-right text-[13px] tabular-nums text-mute">
                    {r.setup ? t("scan.grade", { grade: r.setup.grade, rr: r.setup.rr.toFixed(1) }) : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-[13px] text-mute">{t("scan.hint")}</p>
      </div>
    </div>
  );
}

function rank(r: ScanRow) {
  if (!r.setup) return 9;
  return (r.setup.tapped ? 0 : 3) + { A: 0, B: 1, C: 2 }[r.setup.grade];
}

import { sniperGrade, type Pillar, type SniperTier } from "@/lib/desk/sniper";
import type { T } from "@/lib/desk/settings";
import type { Dir, Setup } from "@/lib/desk/types";
import { BOX, BOX_TONE, type Tone } from "./Chips";

const TIER_TONE: Record<SniperTier, Tone> = { aplus: "jade", sniper: "jade", partial: "gold", weak: "coral" };
const DOT: Record<SniperTier, string> = { aplus: "bg-jade", sniper: "bg-jade", partial: "bg-gold", weak: "bg-coral" };

/** Sniper readiness: the three ICT pillars (bias / trigger / precision) and the missing core confluence. */
export default function SniperPanel({ setup, dir, tf, htf, t }: { setup: Setup; dir: Dir; tf: string; htf: string; t: T }) {
  const g = sniperGrade(setup);
  const checkLabel = (k: string) => t(k === "location" ? `check.location.${dir}` : `check.${k}`, { tf, htf });

  return (
    <div className={`${BOX} ${BOX_TONE[TIER_TONE[g.tier]]} mt-6`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <span aria-hidden className={`h-2 w-2 rounded-full ${DOT[g.tier]} ${g.tier === "aplus" ? "animate-pulse" : ""}`} />
          {t("sniper.title")}
        </span>
        <span className="text-[13px] font-semibold">{t(`sniper.tier.${g.tier}`)}</span>
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        {g.pillars.map((p) => (
          <div
            key={p.pillar}
            className={`rounded-md border px-2 py-1.5 text-center ${p.coreMet ? "border-jade/40 bg-jade/10" : "border-line bg-deck/40"}`}
          >
            <div className={`text-[12px] font-semibold ${p.coreMet ? "text-jade" : "text-mute"}`}>{t(`sniper.pillar.${p.pillar}`)}</div>
            <div className="mt-0.5 text-[11px] text-mute tabular-nums">
              {p.coreMet ? "✓" : "—"}
              {p.supportTotal > 0 && (
                <span className="ml-1">
                  +{p.support}/{p.supportTotal}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {g.missing ? (
        <p className="mt-2.5 text-[12px] text-ink">{t("sniper.missing", { what: checkLabel(g.missing) })}</p>
      ) : (
        <p className="mt-2.5 text-[12px] text-jade">{t("sniper.allCore")}</p>
      )}
      <p className="mt-1 text-[11px] text-mute">{t("sniper.note")}</p>
    </div>
  );
}

export type { Pillar };

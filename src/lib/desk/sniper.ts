import type { CheckKey, Setup } from "./types";

/**
 * Sniper readiness: group the setup's ICT confluences into the three pillars a
 * high-probability ("sniper") entry needs, and say which core piece is missing.
 * This measures CONFLUENCE QUALITY from the checks the engine already ran — it is
 * not a profit guarantee (an unproven setup still carries the "Not proven yet" chip).
 */

export type Pillar = "bias" | "trigger" | "precision";
export const PILLARS: readonly Pillar[] = ["bias", "trigger", "precision"];

/** Core = the confluence that defines the pillar (missing it fails the pillar). Support = strengthens it. */
const CORE: Record<Pillar, readonly CheckKey[]> = {
  bias: ["htf"],
  trigger: ["sweep", "fvg"],
  precision: ["location"],
};
const SUPPORT: Record<Pillar, readonly CheckKey[]> = {
  bias: ["structure"],
  trigger: ["displacement", "inducement"],
  precision: ["killzone", "fresh", "judas", "nyo", "smt"],
};

export type SniperTier = "aplus" | "sniper" | "partial" | "weak";

export interface PillarState {
  pillar: Pillar;
  coreMet: boolean;
  missingCore: CheckKey[];
  support: number;
  supportTotal: number;
}

export interface SniperGrade {
  tier: SniperTier;
  pillars: PillarState[];
  /** how many of the three pillar cores passed (0–3) */
  cores: number;
  /** the single most important missing core confluence, in pillar order; null when all cores pass */
  missing: CheckKey | null;
}

export function sniperGrade(setup: Setup): SniperGrade {
  const ok = new Set(setup.checks.filter((c) => c.ok).map((c) => c.key));
  const pillars: PillarState[] = PILLARS.map((pillar) => {
    const missingCore = CORE[pillar].filter((k) => !ok.has(k));
    const support = SUPPORT[pillar].filter((k) => ok.has(k)).length;
    return { pillar, coreMet: missingCore.length === 0, missingCore, support, supportTotal: SUPPORT[pillar].length };
  });
  const cores = pillars.filter((p) => p.coreMet).length;
  const tier: SniperTier = cores === 3 ? (setup.grade === "A" ? "aplus" : "sniper") : cores === 2 ? "partial" : "weak";
  const missing = pillars.find((p) => !p.coreMet)?.missingCore[0] ?? null;
  return { tier, pillars, cores, missing };
}

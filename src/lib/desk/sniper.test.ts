import { describe, expect, it } from "vitest";
import { sniperGrade } from "./sniper";
import type { CheckKey, Setup } from "./types";

const mk = (grade: "A" | "B" | "C", ...on: CheckKey[]): Setup =>
  ({ grade, checks: (["structure", "htf", "location", "displacement", "fvg", "sweep", "fresh", "killzone", "judas", "nyo", "inducement", "smt"] as CheckKey[]).map((key) => ({ key, ok: on.includes(key) })) }) as Setup;

describe("sniperGrade", () => {
  it("A+ sniper: all three pillar cores + grade A", () => {
    const g = sniperGrade(mk("A", "htf", "sweep", "fvg", "location"));
    expect(g).toMatchObject({ tier: "aplus", cores: 3, missing: null });
  });
  it("same cores but grade B is 'sniper', not A+", () => {
    expect(sniperGrade(mk("B", "htf", "sweep", "fvg", "location")).tier).toBe("sniper");
  });
  it("trigger needs BOTH sweep and fvg", () => {
    const g = sniperGrade(mk("A", "htf", "sweep", "location")); // fvg missing
    expect(g.tier).toBe("partial");
    expect(g.cores).toBe(2);
    expect(g.missing).toBe("fvg");
    expect(g.pillars.find((p) => p.pillar === "trigger")).toMatchObject({ coreMet: false, missingCore: ["fvg"] });
  });
  it("weak: one or zero cores", () => {
    expect(sniperGrade(mk("C", "htf")).tier).toBe("weak");
    expect(sniperGrade(mk("C")).cores).toBe(0);
  });
  it("missing follows pillar order (bias → trigger → precision)", () => {
    expect(sniperGrade(mk("A", "sweep", "fvg", "location")).missing).toBe("htf");
  });
  it("counts support confluences per pillar", () => {
    const g = sniperGrade(mk("A", "htf", "structure", "sweep", "fvg", "displacement", "location", "killzone", "fresh"));
    expect(g.pillars.find((p) => p.pillar === "bias")).toMatchObject({ support: 1, supportTotal: 1 });
    expect(g.pillars.find((p) => p.pillar === "precision")).toMatchObject({ support: 2, supportTotal: 5 });
  });
});

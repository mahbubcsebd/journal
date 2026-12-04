import { describe, expect, it } from "vitest";
import { FAR_RISK_MULT, setupReach } from "./setupReach";
import type { Setup } from "./types";

// A bull zone: enter at the top edge (3603.709), stop below (3559.939) → risk 43.77.
const bull = { dir: "bull", zoneTop: 3603.709, zoneBottom: 3559.939, entry: 3603.709, stop: 3559.939 } as Setup;
const bear = { dir: "bear", zoneTop: 3650, zoneBottom: 3600, entry: 3600, stop: 3650 } as Setup;

describe("setupReach", () => {
  it("far: price well above a buy zone (the reported case) is stale", () => {
    const r = setupReach(bull, 3717.82); // 114.1 above entry, risk 43.77 → 2.6×
    expect(r).toMatchObject({ inside: false, gone: false, far: true });
    expect(r.distance).toBeCloseTo(114.11, 1);
    expect(r.risk).toBeCloseTo(43.77, 2);
  });
  it("near: a pullback within the risk is a healthy wait, not stale", () => {
    const r = setupReach(bull, 3603.709 + 0.9 * 43.77); // 0.9× risk away
    expect(r).toMatchObject({ inside: false, gone: false, far: false });
  });
  it("the threshold is exactly FAR_RISK_MULT × risk", () => {
    const risk = Math.abs(bull.entry - bull.stop);
    expect(setupReach(bull, bull.entry + FAR_RISK_MULT * risk - 0.001).far).toBe(false);
    expect(setupReach(bull, bull.entry + FAR_RISK_MULT * risk + 0.001).far).toBe(true);
  });
  it("inside the zone is ready, never far", () => {
    expect(setupReach(bull, 3580)).toMatchObject({ inside: true, far: false });
  });
  it("gone (price below a buy zone) is never far", () => {
    expect(setupReach(bull, 3500)).toMatchObject({ gone: true, far: false });
  });
  it("bear zone: price far below is stale", () => {
    const r = setupReach(bear, 3600 - 2 * 50); // risk 50, 100 below → 2×
    expect(r.far).toBe(true);
  });
  it("zero risk never marks far (can't size it anyway)", () => {
    expect(setupReach({ ...bull, stop: bull.entry } as Setup, 4000).far).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { lossPerLot, positionRisk, preTradeChecks, spreadShare } from "./positionRisk";
import type { OpenPosition } from "./types";

const pos = (over: Partial<OpenPosition> = {}): OpenPosition => ({
  ticket: 1,
  symbol: "XAUUSD",
  dir: "bull",
  volume: 0.02,
  priceOpen: 3658.166,
  priceCurrent: 3651.18,
  sl: 3642.788,
  tp: 3690,
  profit: -13.97,
  swap: 0,
  time: 0,
  digits: 3,
  comment: "",
  ...over,
});

describe("lossPerLot", () => {
  it("uses 100 oz contracts for gold without broker info", () => {
    expect(lossPerLot("XAUUSD", 3658, 3648, null).perLot).toBeCloseTo(1000);
  });
});

describe("positionRisk", () => {
  it("flags a buy risking about 6% of a 519 balance against a 2% limit", () => {
    const r = positionRisk(pos(), 519.33, 10.39);
    expect(r.risk).toBeCloseTo(30.76, 1);
    expect(r.pct).toBeCloseTo(0.0592, 3);
    expect(r.over).toBe(true);
  });

  it("is within the limit at 0.01 lot and a 1.6% stop budget", () => {
    expect(positionRisk(pos({ volume: 0.01 }), 1000, 16).over).toBe(false);
  });

  it("treats a missing stop as over the limit", () => {
    const r = positionRisk(pos({ sl: null }), 519, 10);
    expect(r.risk).toBeNull();
    expect(r.over).toBe(true);
  });

  it("counts a stop past entry in profit as no risk", () => {
    const r = positionRisk(pos({ sl: 3660 }), 519, 10);
    expect(r.risk).toBeLessThan(0);
    expect(r.over).toBe(false);
  });

  it("handles sells", () => {
    const r = positionRisk(pos({ dir: "bear", priceOpen: 3650, sl: 3655, volume: 0.01 }), 519, 10);
    expect(r.risk).toBeCloseTo(5);
    expect(r.over).toBe(false);
  });
});

describe("preTradeChecks", () => {
  const base = { trend: "bull" as const, htfTrend: "bull" as const, setupDir: "bull" as const, confirmed: true, overRisk: false, newsNear: false };

  it("passes when everything lines up", () => {
    expect(preTradeChecks(base).every((x) => x.ok)).toBe(true);
  });

  it("fails trend when the higher timeframe disagrees", () => {
    expect(preTradeChecks({ ...base, htfTrend: "bear" }).find((x) => x.key === "trend")?.ok).toBe(false);
  });

  it("fails a spread above 10% of the stop and skips an unknown one", () => {
    const wide = preTradeChecks({ ...base, spreadShare: spreadShare(0.4, 3650, 3647) });
    expect(wide.find((x) => x.key === "spread")?.ok).toBe(false);
    expect(preTradeChecks({ ...base, spreadShare: spreadShare(null, 3650, 3647) }).some((x) => x.key === "spread")).toBe(false);
  });

  it("fails news and lot independently", () => {
    const r = preTradeChecks({ ...base, newsNear: true, overRisk: true });
    expect(r.filter((x) => !x.ok).map((x) => x.key)).toEqual(["lot", "news"]);
  });
});

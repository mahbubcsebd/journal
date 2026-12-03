import { describe, expect, it } from "vitest";
import { atrSeries, detectPatterns } from "./candlePatterns";
import type { Candle } from "./types";

const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: i * 60, open, high, low, close });

/** Twenty falling candles, 1.0 range each, ending near 80. */
function downtrend(): Candle[] {
  return Array.from({ length: 20 }, (_, i) => {
    const open = 100 - i;
    return bar(i, open, open + 0.2, open - 1.2, open - 1);
  });
}

function uptrend(): Candle[] {
  return Array.from({ length: 20 }, (_, i) => {
    const open = 100 + i;
    return bar(i, open, open + 1.2, open - 0.2, open + 1);
  });
}

describe("atrSeries", () => {
  it("averages true range", () => {
    const atr = atrSeries(downtrend());
    expect(atr[19]).toBeCloseTo(1.4, 5);
  });
});

describe("detectPatterns", () => {
  it("finds a bullish engulfing at a swing low", () => {
    const cs = downtrend();
    // bearish candle, then a bullish candle that swallows it
    cs.push(bar(20, 80, 80.2, 78.8, 79));
    cs.push(bar(21, 79, 81, 78.9, 80.6));
    const last = detectPatterns(cs).at(-1);
    expect(last?.kind).toBe("bullEngulf");
    expect(last?.dir).toBe("bull");
    expect(last?.index).toBe(21);
    expect(last?.low).toBeCloseTo(78.8);
  });

  it("finds a hammer at a swing low", () => {
    const cs = downtrend();
    cs.push(bar(20, 80, 80.15, 77.5, 80.1));
    const last = detectPatterns(cs).at(-1);
    expect(last?.kind).toBe("hammer");
  });

  it("ignores a hammer shape that is not at a swing low", () => {
    const cs = uptrend();
    cs.push(bar(20, 120.9, 121.05, 118.5, 121));
    expect(detectPatterns(cs).some((p) => p.index === 20 && p.kind === "hammer")).toBe(false);
  });

  it("finds a shooting star at a swing high", () => {
    const cs = uptrend();
    cs.push(bar(20, 120, 122.6, 119.9, 119.95));
    expect(detectPatterns(cs).at(-1)?.kind).toBe("shootingStar");
  });

  it("finds a morning star", () => {
    const cs = downtrend();
    cs.push(bar(20, 80, 80.1, 78.4, 78.5));
    cs.push(bar(21, 78.5, 78.7, 78.1, 78.4));
    cs.push(bar(22, 78.4, 79.8, 78.3, 79.7));
    expect(detectPatterns(cs).at(-1)?.kind).toBe("morningStar");
  });

  it("returns nothing for too few candles", () => {
    expect(detectPatterns(downtrend().slice(0, 10))).toEqual([]);
  });
});

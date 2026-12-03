import { describe, expect, it } from "vitest";
import { isBreakoutLive, londonBreakout, londonOffsetHours, nyBreakout, orderBreakouts, zoneOffsetHours } from "./londonBreakout";
import type { Candle } from "./types";

describe("orderBreakouts", () => {
  it("moves a fresh New York signal above a finished London one", () => {
    const reads = [
      { kind: "london", status: "closed", fresh: false },
      { kind: "ny", status: "open", fresh: true },
    ] as const;
    expect(orderBreakouts(reads).map((r) => r.kind)).toEqual(["ny", "london"]);
  });

  it("a missed running trade is not live and keeps its place", () => {
    const reads = [
      { kind: "london", status: "open", fresh: false },
      { kind: "ny", status: "forming", fresh: false },
    ] as const;
    expect(reads.some(isBreakoutLive)).toBe(false);
    expect(orderBreakouts(reads).map((r) => r.kind)).toEqual(["london", "ny"]);
  });

  it("keeps the order when nothing is live", () => {
    const reads = [
      { kind: "london", status: "forming", fresh: false },
      { kind: "ny", status: "forming", fresh: false },
    ] as const;
    expect(orderBreakouts(reads).map((r) => r.kind)).toEqual(["london", "ny"]);
    expect(reads.some(isBreakoutLive)).toBe(false);
  });
});

/** 2 Jan 2025 (winter: London = UTC). */
const DAY = Date.UTC(2025, 0, 2) / 1000;
const h = (hour: number, open: number, high: number, low: number, close: number): Candle => ({ time: DAY + hour * 3600, open, high, low, close });
const asia = Array.from({ length: 6 }, (_, i) => h(i, 101, 102, 100, 101));
const at = (hour: number) => DAY + hour * 3600;

describe("londonBreakout", () => {
  it("is forming during the Asian session", () => {
    expect(londonBreakout(asia.slice(0, 4), "H1", at(4.5))?.status).toBe("forming");
  });

  it("waits for London, then reports no break after it", () => {
    const quiet = [...asia, h(6, 101, 101.5, 100.5, 101), h(7, 101, 101.8, 100.4, 101.2)];
    expect(londonBreakout(quiet, "H1", at(8.5))?.status).toBe("waiting");
    const late = [...quiet, h(8, 101, 101.5, 100.5, 101), h(9, 101, 101.5, 100.5, 101)];
    expect(londonBreakout(late, "H1", at(10.5))?.status).toBe("noBreak");
  });

  it("takes the first London close above the range: stop mid-range, 2R target, fresh for one candle", () => {
    const c = [...asia, h(6, 101, 101.5, 100.5, 101), h(7, 101, 103.2, 101, 103)];
    const r = londonBreakout(c, "H1", at(8.2));
    expect(r?.status).toBe("open");
    expect(r?.trade).toMatchObject({ dir: "bull", entry: 103, stop: 101, target: 107 });
    expect(r?.fresh).toBe(true);
    expect(londonBreakout(c, "H1", at(9.2))?.fresh).toBe(false);
  });

  it("follows the trade to target or stop", () => {
    const base = [...asia, h(7, 101, 103.2, 101, 103)];
    expect(londonBreakout([...base, h(8, 103, 108, 102.5, 107.5)], "H1", at(9.5))?.status).toBe("target");
    expect(londonBreakout([...base, h(8, 103, 103.5, 100.8, 101)], "H1", at(9.5))?.status).toBe("stop");
  });

  it("sells a close below the range", () => {
    const r = londonBreakout([...asia, h(8, 100.5, 100.6, 98.5, 99)], "H1", at(9.1));
    expect(r?.trade).toMatchObject({ dir: "bear", entry: 99, stop: 101, target: 95 });
  });

  it("skips timeframes above H1 and days without an Asian range", () => {
    expect(londonBreakout(asia, "H4", at(8))).toBeNull();
    expect(londonBreakout([], "M15", at(8))).toBeNull();
  });

  it("New York trades the London range in the New York window (winter: 12:00–15:00 UTC)", () => {
    const london = [h(7, 101, 102, 100, 101), h(8, 101, 102, 100, 101), h(9, 101, 102, 100, 101)];
    const c = [...asia, ...london, h(10, 101, 101.5, 100.5, 101)];
    const waiting = nyBreakout(c, "H1", at(11.5));
    expect(waiting?.status).toBe("waiting");
    expect(waiting?.tradeFrom).toBe(at(12));
    const r = nyBreakout([...c, h(12, 101, 101.2, 98.5, 99)], "H1", at(13.1));
    expect(r?.trade).toMatchObject({ dir: "bear", entry: 99, stop: 101, target: 95 });
    expect(r?.fresh).toBe(true);
  });

  it("knows New York is 5 hours behind UTC in winter, 4 in summer", () => {
    expect(zoneOffsetHours("America/New_York", at(12))).toBe(-5);
    expect(zoneOffsetHours("America/New_York", Date.UTC(2025, 6, 1, 12) / 1000)).toBe(-4);
  });

  it("moves London an hour earlier in summer", () => {
    expect(londonOffsetHours(Date.UTC(2025, 6, 1, 7) / 1000)).toBe(1);
    expect(londonOffsetHours(at(7))).toBe(0);
  });
});

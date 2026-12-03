import { describe, expect, it } from "vitest";
import { CONFIRM_BARS, confirmEntry, withPrice } from "./confirmEntry";
import type { Candle, Setup } from "./types";

const setup: Setup = {
  dir: "bull",
  obId: "ob",
  zoneTop: 80,
  zoneBottom: 78,
  entry: 80,
  stop: 77,
  target: 90,
  targetKind: "FIXED",
  rr: 3.3,
  grade: "A",
  checks: [],
  tapped: false,
};

/** Nineteen falling candles from 100 down to 81, above the zone, then whatever is pushed. */
function fall(): Candle[] {
  return Array.from({ length: 19 }, (_, i) => {
    const open = 100 - i;
    return { time: i * 60, open, high: open + 0.2, low: open - 1.2, close: open - 1 };
  });
}

describe("confirmEntry", () => {
  it("waits for the touch", () => {
    expect(confirmEntry(setup, fall(), 0).status).toBe("touch");
  });

  it("counts candles left after the touch", () => {
    const cs = fall();
    cs.push({ time: 1200, open: 80, high: 80.2, low: 79.5, close: 79.8 });
    const r = confirmEntry(setup, cs, 0);
    expect(r.status).toBe("waiting");
    expect(r.barsLeft).toBe(CONFIRM_BARS);
  });

  it("confirms on a bullish engulfing in the zone and plans a candle stop", () => {
    const cs = fall();
    cs.push({ time: 1200, open: 80, high: 80.2, low: 78.8, close: 79 });
    cs.push({ time: 1260, open: 79, high: 81, low: 78.9, close: 80.6 });
    const r = withPrice(confirmEntry(setup, cs, 0), setup, 80.6);
    expect(r.status).toBe("confirmed");
    expect(r.trigger?.kind).toBe("bullEngulf");
    expect(r.plan?.stop).toBeLessThan(78.8);
    expect(r.plan?.target).toBe(90);
  });

  it("is missed when the confirmation is older than the last closed candle", () => {
    const cs = fall();
    cs.push({ time: 1200, open: 80, high: 80.2, low: 78.8, close: 79 });
    cs.push({ time: 1260, open: 79, high: 81, low: 78.9, close: 80.6 });
    cs.push({ time: 1320, open: 80.6, high: 81.5, low: 80.4, close: 81.2 });
    expect(confirmEntry(setup, cs, 0).status).toBe("missed");
  });

  it("is stopped when the SMC stop is hit first", () => {
    const cs = fall();
    cs.push({ time: 1200, open: 80, high: 80.2, low: 76.5, close: 77.5 });
    expect(confirmEntry(setup, cs, 0).status).toBe("stopped");
  });

  it("ignores touches before the zone existed", () => {
    const cs = fall();
    cs.push({ time: 1200, open: 80, high: 80.2, low: 79.5, close: 79.8 });
    expect(confirmEntry(setup, cs, 1200).status).toBe("touch");
  });
});

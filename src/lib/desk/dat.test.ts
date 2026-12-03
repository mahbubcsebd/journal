import { describe, expect, it } from "vitest";
import type { CandlePattern } from "./candlePatterns";
import { evaluateDat, withContext } from "./dat";
import type { Analysis, EconomicEvent } from "./types";

function analysis(over: Partial<Analysis> = {}): Analysis {
  return {
    symbol: "XAUUSD",
    tf: "M15",
    trend: "bull",
    htf: "H4",
    htfTrend: "bull",
    atr: 2,
    lastClose: 101,
    lastTime: 1000,
    swings: [{ time: 950, price: 98.5, kind: "low", label: "HL" }],
    events: [],
    orderBlocks: [
      {
        id: "ob1",
        dir: "bull",
        top: 100,
        bottom: 98,
        time: 100,
        createdTime: 200,
        origin: "BOS",
        mitigated: true,
        mitigatedTime: 900,
        factors: { displacement: true, fvg: true, sweep: false, goodLocation: true, fresh: true },
        score: 4,
      },
    ],
    breakers: [],
    fvgs: [],
    liquidity: [{ id: "l1", side: "buy", kind: "PDH", price: 110, fromTime: 0, swept: false }],
    inducements: [],
    sweeps: [],
    range: { high: 112, low: 94, eq: 103, fromTime: 0 },
    ote: null,
    sessions: [],
    asia: null,
    judas: null,
    smt: null,
    levels: [],
    setup: null,
    setupNote: "",
    ...over,
  };
}

const engulf: CandlePattern = { kind: "bullEngulf", dir: "bull", index: 49, start: 900, time: 960, low: 98.5, high: 101, strength: 3 };

describe("withContext", () => {
  it("tags a pattern inside a same-direction order block in discount", () => {
    const [ctx] = withContext([engulf], analysis());
    expect(ctx.factors).toEqual(["ob", "location"]);
    expect(ctx.atArea).toBe(true);
  });

  it("is not at an area when only in discount", () => {
    const [ctx] = withContext([{ ...engulf, low: 90, high: 91 }], analysis({ orderBlocks: [] }));
    expect(ctx.atArea).toBe(false);
  });
});

describe("evaluateDat", () => {
  const base = { closedCount: 50, price: 101, events: [] as EconomicEvent[], now: 0 };

  it("is ready when every check passes and plans entry, stop beyond the candle, and target at liquidity", () => {
    const a = analysis();
    const r = evaluateDat({ ...base, analysis: a, patterns: withContext([engulf], a) });
    expect(r.verdict).toBe("ready");
    expect(r.next).toBeNull();
    expect(r.plan?.stop).toBeCloseTo(98.3);
    expect(r.plan?.target).toBe(110);
    expect(r.plan?.rr).toBeGreaterThanOrEqual(1.5);
  });

  it("waits for confirmation when the pattern is stale", () => {
    const a = analysis();
    const r = evaluateDat({ ...base, closedCount: 60, analysis: a, patterns: withContext([engulf], a) });
    expect(r.verdict).toBe("wait");
    expect(r.next).toBe("confirm");
  });

  it("stands aside with no trend", () => {
    const a = analysis({ trend: "neutral" });
    expect(evaluateDat({ ...base, analysis: a, patterns: [] }).verdict).toBe("avoid");
  });

  it("stands aside near high-impact news", () => {
    const a = analysis();
    const event: EconomicEvent = { id: "n", title: "CPI", country: "US", date: "", timestamp: 5000, impact: "High" };
    const r = evaluateDat({ ...base, analysis: a, patterns: withContext([engulf], a), events: [event], now: 4000 });
    expect(r.verdict).toBe("avoid");
    expect(r.news?.id).toBe("n");
  });
});

import { describe, expect, it } from "vitest";
import { mtfAlign } from "./mtfAlign";
import type { Bias } from "./types";

const bias = (h4: string, h1: string, m15: string) => ({ H4: h4, H1: h1, M15: m15 }) as unknown as Bias;

describe("mtfAlign", () => {
  it("is aligned when H4, H1 and M15 agree with the setup", () => {
    const r = mtfAlign(bias("bull", "bull", "bull"), "bull");
    expect(r.state).toBe("aligned");
    expect(r.dir).toBe("bull");
    expect(r.rows.map((x) => x.role)).toEqual(["D", "A", "T"]);
  });

  it("is against when the setup fights the aligned stack", () => {
    expect(mtfAlign(bias("bear", "bear", "bear"), "bull").state).toBe("against");
  });

  it("is mixed when one timeframe disagrees or is neutral", () => {
    expect(mtfAlign(bias("bull", "bear", "bull"), "bull").state).toBe("mixed");
    expect(mtfAlign(bias("neutral", "neutral", "neutral"), null).dir).toBeNull();
  });

  it("treats missing bias as mixed", () => {
    const r = mtfAlign(null, null);
    expect(r.state).toBe("mixed");
    expect(r.rows.every((x) => x.trend === "neutral")).toBe(true);
  });
});

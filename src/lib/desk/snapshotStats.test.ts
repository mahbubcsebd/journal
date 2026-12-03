import { describe, expect, it } from "vitest";
import { conditionStats } from "./snapshotStats";
import type { JournalTrade, TradeSnapshot } from "./types";

const snapshot = (trend: boolean): TradeSnapshot => ({ entryMode: "limit", checks: { trend, confirm: false, lot: true, news: true } });
const trade = (resultR: number, trend: boolean, status: JournalTrade["status"] = "closed") =>
  ({ status, resultR, snapshot: snapshot(trend) }) as JournalTrade;

describe("conditionStats", () => {
  it("splits finished trades by whether a condition was met", () => {
    const { total, rows } = conditionStats([trade(2, true), trade(-1, true), trade(-1, false)]);
    const trend = rows.find((r) => r.key === "trend");
    expect(total).toBe(3);
    expect(trend?.met).toEqual({ trades: 2, winRate: 0.5, avgR: 0.5 });
    expect(trend?.notMet.avgR).toBe(-1);
  });

  it("ignores open trades and conditions that were never recorded", () => {
    const { total, rows } = conditionStats([trade(0, true, "open"), trade(1, true)]);
    expect(total).toBe(1);
    expect(rows.some((r) => r.key === "spread")).toBe(false);
  });
});

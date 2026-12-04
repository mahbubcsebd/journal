import { describe, expect, it } from "vitest";
import type { ConfirmEntry } from "./confirmEntry";
import type { SessionBreakout } from "./londonBreakout";
import type { Setup } from "./types";
import { upcomingEntries } from "./upcomingEntries";

const setup = { dir: "bull", entry: 100, stop: 95, target: 120 } as Setup;
const bo = (over: Partial<SessionBreakout>): SessionBreakout => ({
  kind: "london",
  high: 102,
  low: 98,
  mid: 100,
  rangeTo: 600,
  tradeFrom: 700,
  tradeTo: 1000,
  status: "waiting",
  trade: null,
  fresh: false,
  ...over,
});

describe("upcomingEntries", () => {
  it("puts live entries first, then upcoming by window, then finished", () => {
    const list = upcomingEntries({
      setup,
      confirm: null,
      breakouts: [bo({ kind: "ny", tradeFrom: 1200, tradeTo: 1500, status: "forming" }), bo({ status: "stop" })],
      price: 104,
      now: 800,
    });
    expect(list.map((e) => [e.source, e.when])).toEqual([
      ["smc", "next"],
      ["ny", "next"],
      ["london", "done"],
    ]);
    expect(list[0].away).toBe(4);
    expect(list[1].untested).toBe(true);
  });

  it("a breakout window that is open is live; a fresh signal says enter", () => {
    const waiting = upcomingEntries({ setup: null, confirm: null, breakouts: [bo({})], price: 100, now: 750 });
    expect(waiting[0]).toMatchObject({ when: "watch", text: "up.bo.waiting" });
    const trade = { dir: "bear" as const, entry: 97, stop: 100, target: 91, rr: 2, signalTime: 800 };
    const enter = upcomingEntries({ setup: null, confirm: null, breakouts: [bo({ status: "open", trade, fresh: true })], price: 97, now: 950 });
    expect(enter[0]).toMatchObject({ when: "enter", text: "up.bo.enter", dir: "bear", price: 97 });
  });

  it("a trade that started earlier is 'running' and sinks below what is still to come", () => {
    const trade = { dir: "bull" as const, entry: 103, stop: 100, target: 109, rr: 2, signalTime: 700 };
    const list = upcomingEntries({ setup, confirm: null, breakouts: [bo({ status: "open", trade, fresh: false })], price: 104, now: 950 });
    expect(list.map((e) => [e.source, e.when])).toEqual([
      ["smc", "next"],
      ["london", "running"],
    ]);
  });

  it("a nearby SMC zone is a waiting limit", () => {
    expect(upcomingEntries({ setup, confirm: null, breakouts: [], price: 103, now: 1 })[0]).toMatchObject({ when: "next", text: "up.smc.limit" });
  });

  it("an SMC zone more than 1.5x the risk away is stale (done), not a live limit", () => {
    // entry 100, stop 95 → risk 5; price 110 is 10 away (2x risk).
    expect(upcomingEntries({ setup, confirm: null, breakouts: [], price: 110, now: 1 })[0]).toMatchObject({ when: "done", text: "up.smc.far" });
  });

  it("marks the SMC setup unproven for swing", () => {
    expect(upcomingEntries({ setup, confirm: null, breakouts: [], price: 100, now: 1, smcUntested: true })[0].untested).toBe(true);
    expect(upcomingEntries({ setup, confirm: null, breakouts: [], price: 100, now: 1 })[0].untested).toBe(false);
  });

  it("shows a confirmed SMC entry at the confirmation price", () => {
    const confirm = { status: "confirmed", plan: { entry: 101, stop: 96, target: 120, rr: 3.8 } } as ConfirmEntry;
    expect(upcomingEntries({ setup, confirm, breakouts: [], price: 101, now: 1 })[0]).toMatchObject({ when: "enter", text: "up.smc.ready", price: 101 });
  });

  it("lists a breakout window before its range has candles, and drops it once the window is over", () => {
    const slot = { kind: "london" as const, rangeTo: 600, tradeFrom: 700, tradeTo: 1000 };
    expect(upcomingEntries({ setup: null, confirm: null, breakouts: [], slots: [slot], price: null, now: 100 })[0]).toMatchObject({ when: "next", text: "up.bo.forming" });
    expect(upcomingEntries({ setup: null, confirm: null, breakouts: [], slots: [slot], price: null, now: 1100 })).toEqual([]);
    expect(upcomingEntries({ setup: null, confirm: null, breakouts: [bo({})], slots: [slot], price: null, now: 100 })).toHaveLength(1);
  });
});

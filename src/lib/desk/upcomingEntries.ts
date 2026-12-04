import type { ConfirmEntry } from "./confirmEntry";
import type { BreakoutKind, SessionBreakout } from "./londonBreakout";
import { setupReach } from "./setupReach";
import type { Dir, Setup } from "./types";

/**
 * Every entry the desk plans today, in one list: what is live now first, then what
 * comes next (by time), then what is finished. The panel turns `text` into words.
 */

/**
 * enter: act now · watch: its window is open, the trigger can come any candle ·
 * next: later today · running: a trade started earlier (missed, do not chase) · done.
 */
export type EntryWhen = "enter" | "watch" | "next" | "running" | "done";
export type EntrySource = "smc" | BreakoutKind;

export interface PlannedEntry {
  source: EntrySource;
  when: EntryWhen;
  dir: Dir | null;
  /** i18n key */
  text: string;
  price?: number;
  high?: number;
  low?: number;
  /** signal window (breakouts) */
  from?: number;
  to?: number;
  /** range complete at (breakouts) */
  until?: number;
  /** distance from the live price to `price` */
  away?: number;
  /** a strategy that has not been proven on a backtest */
  untested?: boolean;
}

/** Signal window of a breakout that has no usable range yet (early morning). */
export interface BreakoutSlot {
  kind: BreakoutKind;
  rangeTo: number;
  tradeFrom: number;
  tradeTo: number;
}

interface Input {
  /** null when there is no setup or the SMC setup is hidden */
  setup: Setup | null;
  confirm: ConfirmEntry | null;
  breakouts: readonly SessionBreakout[];
  /** windows for breakouts not read yet; ignored when a read of the same kind exists */
  slots?: readonly BreakoutSlot[];
  price: number | null;
  now: number;
  /** the SMC setup's style has no backtest yet (swing) */
  smcUntested?: boolean;
}

const UNTESTED: ReadonlySet<EntrySource> = new Set(["ny"]);
const ORDER: Record<EntryWhen, number> = { enter: 0, watch: 1, next: 2, running: 3, done: 4 };

function smcEntry(setup: Setup, confirm: ConfirmEntry | null, price: number | null): PlannedEntry {
  const base = { source: "smc" as const, dir: setup.dir, price: setup.entry, away: price === null ? undefined : Math.abs(price - setup.entry) };
  if (!confirm) {
    // Price is too far from the zone to be a live plan — show it as done, not a waiting limit.
    if (price !== null && setupReach(setup, price).far) return { ...base, when: "done", text: "up.smc.far" };
    return { ...base, when: "next", text: "up.smc.limit" };
  }
  if (confirm.status === "confirmed" && confirm.plan) return { ...base, when: "enter", text: "up.smc.ready", price: confirm.plan.entry, away: undefined };
  if (confirm.status === "waiting") return { ...base, when: "watch", text: "up.smc.confirm", away: undefined };
  if (confirm.status === "touch") return { ...base, when: "next", text: "up.smc.confirm" };
  return { ...base, when: "done", text: `entry.status.${confirm.status}`, away: undefined };
}

function breakoutEntry(b: SessionBreakout, now: number): PlannedEntry {
  const base = { source: b.kind, dir: b.trade?.dir ?? null, from: b.tradeFrom, to: b.tradeTo, untested: UNTESTED.has(b.kind) };
  switch (b.status) {
    case "forming":
      return { ...base, when: "next", text: "up.bo.forming", until: b.rangeTo, high: b.high, low: b.low };
    case "waiting":
      return { ...base, when: now >= b.tradeFrom ? "watch" : "next", text: "up.bo.waiting", high: b.high, low: b.low };
    case "open":
      return b.fresh
        ? { ...base, when: "enter", text: "up.bo.enter", price: b.trade?.entry }
        : { ...base, when: "running", text: "up.bo.open", price: b.trade?.entry };
    default:
      return { ...base, when: "done", text: `up.bo.${b.status}` };
  }
}

function slotEntry(s: BreakoutSlot): PlannedEntry {
  return { source: s.kind, when: "next", dir: null, text: "up.bo.forming", from: s.tradeFrom, to: s.tradeTo, until: s.rangeTo, untested: UNTESTED.has(s.kind) };
}

export function upcomingEntries({ setup, confirm, breakouts, slots = [], price, now, smcUntested = false }: Input): PlannedEntry[] {
  const read = new Set(breakouts.map((b) => b.kind));
  const list: PlannedEntry[] = [
    ...(setup ? [{ ...smcEntry(setup, confirm, price), untested: smcUntested }] : []),
    ...breakouts.map((b) => breakoutEntry(b, now)),
    ...slots.filter((s) => !read.has(s.kind) && now < s.tradeTo).map(slotEntry),
  ];
  // Stable sort: by bucket, then by window start (SMC has none: it is live as soon as price comes).
  return list
    .map((e, i) => ({ e, i }))
    .sort((a, b) => ORDER[a.e.when] - ORDER[b.e.when] || (a.e.from ?? 0) - (b.e.from ?? 0) || a.i - b.i)
    .map(({ e }) => e);
}

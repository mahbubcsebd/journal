import type { Bias, Dir, TF, Trend } from "./types";

/** D.A.T roles: H4 gives the direction, H1 the area, M15 the trigger (entry, stop, target). */
export const DAT_STACK = [
  { role: "D", tf: "H4" },
  { role: "A", tf: "H1" },
  { role: "T", tf: "M15" },
] as const satisfies readonly { role: string; tf: TF }[];

/** The timeframe every trade plan comes from when the plan is locked. */
export const PLAN_TF: TF = "M15";

export type AlignState = "aligned" | "mixed" | "against";

export interface AlignRow {
  role: (typeof DAT_STACK)[number]["role"];
  tf: TF;
  trend: Trend;
}

export interface MtfAlign {
  rows: AlignRow[];
  /** shared direction when all three agree, else null */
  dir: Dir | null;
  /** aligned = all three agree (and the setup, if any, goes their way); against = setup fights them */
  state: AlignState;
}

/** Triple-timeframe alignment from the per-timeframe trend map. */
export function mtfAlign(bias: Bias | null, setupDir: Dir | null): MtfAlign {
  const rows = DAT_STACK.map(({ role, tf }) => ({ role, tf, trend: bias?.[tf] ?? ("neutral" as const) }));
  const first = rows[0].trend;
  const dir = first !== "neutral" && rows.every((r) => r.trend === first) ? first : null;
  const state: AlignState = dir === null ? "mixed" : setupDir !== null && setupDir !== dir ? "against" : "aligned";
  return { rows, dir, state };
}

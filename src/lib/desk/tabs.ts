/** Desk sections. The open one is kept in the URL (?tab=learn) so it can be shared as a link. */
export const DESK_TABS = ["chart", "scanner", "backtest", "journal", "learn"] as const;
export type DeskTab = (typeof DESK_TABS)[number];
export const DESK_TAB_PARAM = "tab";

export function parseDeskTab(value: unknown): DeskTab {
  return DESK_TABS.find((x) => x === value) ?? "chart";
}

import type { Metadata } from "next";
import Desk from "@/components/desk/Desk";
import { DESK_TAB_PARAM, parseDeskTab } from "@/lib/desk/tabs";

export const metadata: Metadata = { title: "SMC Desk" };

/** Live SMC charts, scanner, backtest and reaction zones (data from the SMC server via /api/desk). */
export default async function DeskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  return <Desk initialTab={parseDeskTab(params[DESK_TAB_PARAM])} />;
}

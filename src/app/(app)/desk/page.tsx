import { Suspense } from "react";
import type { Metadata } from "next";
import Desk from "@/components/desk/Desk";
import { DESK_TAB_PARAM, parseDeskTab } from "@/lib/desk/tabs";

export const metadata: Metadata = { title: "SMC Desk" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Reads the open tab from the URL; inside Suspense so the route can still prerender. */
async function DeskWithTab({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  return <Desk initialTab={parseDeskTab(params[DESK_TAB_PARAM])} />;
}

/** Live SMC charts, scanner, backtest and reaction zones (data from the SMC server via /api/desk). */
export default function DeskPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className="h-[calc(100dvh-8rem)] animate-pulse rounded-xl border bg-card/40" />}>
      <DeskWithTab searchParams={searchParams} />
    </Suspense>
  );
}

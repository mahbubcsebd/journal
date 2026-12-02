"use client";

import { PanelLeftOpen } from "lucide-react";
import { useT } from "@/components/i18n/t";
import { Button } from "@/components/ui/button";
import { setSidebarMode, useSidebarMode } from "./sidebar-state";

/** Desktop header button that brings a closed sidebar back. */
export function SidebarOpenButton() {
  const t = useT();
  if (useSidebarMode() !== "closed") return null;
  return (
    <Button
      variant="outline"
      size="icon"
      className="hidden lg:inline-flex"
      aria-label={t("Open sidebar")}
      title={t("Open sidebar")}
      onClick={() => setSidebarMode("open")}
    >
      <PanelLeftOpen />
    </Button>
  );
}

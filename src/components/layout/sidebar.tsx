"use client";

import { ChevronsLeft, ChevronsRight, PanelLeftClose } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NAV } from "./nav-config";
import { setSidebarMode, useSidebarMode } from "./sidebar-state";
import { useT } from "@/components/i18n/t";

type NavListProps = { layoutKey: string; onNavigate?: () => void; collapsed?: boolean };

/**
 * On dynamic routes the pathname is request data, so the active state streams
 * in behind Suspense; the fallback renders the same list with nothing active.
 */
export function NavList(props: NavListProps) {
  return (
    <Suspense fallback={<NavLinks {...props} pathname={null} />}>
      <ActiveNavLinks {...props} />
    </Suspense>
  );
}

function ActiveNavLinks(props: NavListProps) {
  return <NavLinks {...props} pathname={usePathname()} />;
}

function NavLinks({ layoutKey, onNavigate, collapsed, pathname }: NavListProps & { pathname: string | null }) {
  const t = useT();
  return (
    <nav className={cn("grid", collapsed ? "gap-3" : "gap-6")}>
      {NAV.map((group) => (
        <div key={group.label} className={cn("grid gap-0.5", collapsed && "border-t pt-3 first:border-t-0 first:pt-0")}>
          <p className={cn("px-3 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase", collapsed && "sr-only")}>
            {t(group.label)}
          </p>
          {group.items.map((item) => {
            const active = pathname != null && (pathname === item.href || pathname.startsWith(item.href + "/"));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                title={collapsed ? t(item.label) : undefined}
                className={cn(
                  "group relative flex h-9 items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium transition-colors",
                  collapsed && "justify-center px-0",
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId={`nav-active-${layoutKey}`}
                    className="absolute inset-0 rounded-lg border bg-card shadow-soft"
                    transition={{ type: "spring", stiffness: 500, damping: 38 }}
                  />
                )}
                <Icon
                  className={cn(
                    "relative size-[18px] transition-colors",
                    active ? "text-brand-ink" : "text-muted-foreground/80 group-hover:text-foreground",
                  )}
                />
                <span className={cn("relative", collapsed && "sr-only")}>{t(item.label)}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export function Sidebar() {
  const t = useT();
  const mode = useSidebarMode();
  if (mode === "closed") return null;
  const collapsed = mode === "collapsed";
  const toggleLabel = t(collapsed ? "Expand sidebar" : "Collapse sidebar");
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-sidebar transition-[width] duration-200 lg:flex print:hidden",
        collapsed ? "w-[4.25rem]" : "w-56 xl:w-64",
      )}
    >
      <div className={cn("flex h-16 shrink-0 items-center", collapsed ? "justify-center" : "px-5")}>
        <Link href="/dashboard" aria-label="Journal">
          {collapsed ? <LogoMark /> : <Logo />}
        </Link>
      </div>
      <div className={cn("flex-1 overflow-x-hidden overflow-y-auto pt-2 pb-6", collapsed ? "px-2" : "px-3")}>
        <NavList layoutKey="desktop" collapsed={collapsed} />
      </div>
      <div className={cn("flex shrink-0 gap-1 border-t p-2", collapsed ? "flex-col items-center" : "justify-between")}>
        <Button
          variant="ghost"
          size={collapsed ? "icon" : "sm"}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => setSidebarMode(collapsed ? "open" : "collapsed")}
        >
          {collapsed ? <ChevronsRight /> : <ChevronsLeft />}
          {!collapsed && t("Collapse")}
        </Button>
        <Button
          variant="ghost"
          size={collapsed ? "icon" : "icon-sm"}
          aria-label={t("Close sidebar")}
          title={t("Close sidebar")}
          onClick={() => setSidebarMode("closed")}
        >
          <PanelLeftClose />
        </Button>
      </div>
    </aside>
  );
}

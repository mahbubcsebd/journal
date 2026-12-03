"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/brand/logo";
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
    <nav className="grid gap-5">
      {NAV.map((group) => (
        <div key={group.label} className="grid gap-0.5">
          <p className="relative flex h-6 items-center px-3 text-[11px] font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase">
            <span className={cn("transition-opacity duration-200", collapsed && "opacity-0")}>{t(group.label)}</span>
            <span
              aria-hidden
              className={cn(
                "absolute inset-x-3 top-1/2 h-px bg-border transition-opacity duration-200",
                collapsed ? "opacity-100" : "opacity-0",
              )}
            />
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
                  "group relative flex h-9 items-center gap-3 rounded-lg px-[13px] text-[13.5px] font-medium whitespace-nowrap transition-colors",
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
                    "relative size-[18px] shrink-0 transition-colors",
                    active ? "text-brand-ink" : "text-muted-foreground/80 group-hover:text-foreground",
                  )}
                />
                <span className={cn("relative transition-opacity duration-200", collapsed && "opacity-0")}>
                  {t(item.label)}
                </span>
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
  const collapsed = useSidebarMode() === "collapsed";
  const toggleLabel = t(collapsed ? "Expand sidebar" : "Collapse sidebar");
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col overflow-hidden border-r bg-sidebar transition-[width] duration-200 ease-out lg:flex print:hidden",
        collapsed ? "w-[4.25rem]" : "w-56 xl:w-64",
      )}
    >
      <div className="relative flex h-16 shrink-0 items-center justify-end border-b pr-[18px]">
        <Link
          href="/dashboard"
          aria-label="Journal"
          tabIndex={collapsed ? -1 : undefined}
          className={cn(
            "absolute left-5 transition-opacity duration-200",
            collapsed && "pointer-events-none opacity-0",
          )}
        >
          <Logo />
        </Link>
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label={toggleLabel}
          aria-expanded={!collapsed}
          title={toggleLabel}
          onClick={() => setSidebarMode(collapsed ? "open" : "collapsed")}
        >
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </Button>
      </div>
      {/* Scrollbar hidden so it never shifts the icon column; wheel/touch still scroll. */}
      <div className="flex-1 overflow-x-hidden overflow-y-auto px-3 pt-4 pb-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <NavList layoutKey="desktop" collapsed={collapsed} />
      </div>
    </aside>
  );
}

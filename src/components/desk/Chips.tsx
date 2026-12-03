"use client";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useT } from "@/lib/desk/settings";

type Dir = "bull" | "bear";

const DIR_CLASS: Record<Dir, string> = {
  bull: "border-jade/50 bg-jade/15 text-jade",
  bear: "border-coral/50 bg-coral/15 text-coral",
};

/** Light buy/sell tint for a whole section (border colour included). */
export const DIR_SECTION: Record<Dir, string> = {
  bull: "border-l-jade bg-jade/[0.07]",
  bear: "border-l-coral bg-coral/[0.07]",
};

/** Same tint for a clickable row, a little stronger on hover. */
export const DIR_ROW: Record<Dir, string> = {
  bull: "bg-jade/[0.08] hover:bg-jade/[0.14]",
  bear: "bg-coral/[0.08] hover:bg-coral/[0.14]",
};

/** The one buy/sell marker on the desk: coloured pill with arrow + word, same everywhere. */
export function DirBadge({ dir, size = "md" }: { dir: Dir; size?: "sm" | "md" }) {
  const t = useT();
  const Arrow = dir === "bull" ? ArrowUpRight : ArrowDownRight;
  const sizing = size === "sm" ? "gap-0.5 px-1.5 py-px text-[11px]" : "gap-1 px-2 py-0.5 text-[12px]";
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border font-bold uppercase tracking-wide ${sizing} ${DIR_CLASS[dir]}`}>
      <Arrow aria-hidden className={size === "sm" ? "size-3" : "size-3.5"} strokeWidth={2.5} />
      {t(dir === "bull" ? "lb.buy" : "lb.sell")}
    </span>
  );
}

const TAG_CLASS = {
  mute: "border-line text-mute",
  gold: "border-gold/40 text-gold",
} as const;

/** Small label chip (SMC, "Not proven yet"): never wraps inside. */
export function Tag({ tone = "mute", children }: { tone?: keyof typeof TAG_CLASS; children: React.ReactNode }) {
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded border px-1.5 py-px text-[11px] font-medium leading-4 ${TAG_CLASS[tone]}`}>
      {children}
    </span>
  );
}

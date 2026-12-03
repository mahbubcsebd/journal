"use client";

import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { Command, CommandGroup, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { ResponsivePopover } from "@/components/ui/responsive-popover";
import { cn } from "@/lib/utils";

// Popover menu for the desk toolbar: toggles keep it open (checkmark), actions close it.
// Same shell as the shadcn Combobox (ResponsivePopover + Command), but many items can be on.

export type DeskMenuItem = {
  key: string;
  label: string;
  hint?: string;
  /** Present → a toggle with a checkmark; absent → a one-shot action. */
  checked?: boolean;
  onSelect(): void;
};

/** Small borderless picker that sits on top of a chart (pane timeframe). */
export const deskOverlayTriggerClass =
  "h-6 w-auto gap-1 border-0 bg-transparent px-1 font-semibold text-ink shadow-none hover:bg-deck [&>svg]:size-3.5";

export const deskTriggerClass =
  "flex h-8 items-center gap-1.5 rounded-md border border-line bg-deck px-2.5 text-[13px] font-semibold text-ink outline-none hover:border-mute focus-visible:border-mute data-[state=open]:border-mute";

export function DeskMenu({
  label,
  badge,
  groups,
  align = "start",
}: {
  label: string;
  /** Short status next to the label, e.g. "5/11". */
  badge?: string;
  groups: DeskMenuItem[][];
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <ResponsivePopover
      open={open}
      onOpenChange={setOpen}
      id={id}
      align={align}
      title={label}
      className="dark w-60"
      trigger={
        <button type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} className={deskTriggerClass}>
          {label}
          {badge && <span className="tabular-nums font-normal text-mute">{badge}</span>}
          <ChevronsUpDownIcon className="size-3.5 text-mute" />
        </button>
      }
    >
      <Command loop>
        <CommandList>
          {groups.map((items, gi) => (
            <div key={items[0]?.key ?? gi}>
              {gi > 0 && <CommandSeparator />}
              <CommandGroup>
                {items.map((item) => (
                  <CommandItem
                    key={item.key}
                    value={item.key}
                    keywords={[item.label]}
                    onSelect={() => {
                      if (item.checked === undefined) setOpen(false);
                      item.onSelect();
                    }}
                  >
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate">{item.label}</span>
                      {item.hint && <span className="truncate text-[11px] text-muted-foreground">{item.hint}</span>}
                    </span>
                    {item.checked !== undefined && (
                      <CheckIcon className={cn("ml-auto !text-foreground", item.checked ? "opacity-100" : "opacity-0")} />
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            </div>
          ))}
        </CommandList>
      </Command>
    </ResponsivePopover>
  );
}

"use client";

import { fmt, fmtClock } from "@/lib/desk/format";
import { useT } from "@/lib/desk/settings";
import type { EntrySource, EntryWhen, PlannedEntry } from "@/lib/desk/upcomingEntries";
import { breakoutSectionId } from "./BreakoutPanel";
import { DIR_ROW, DirBadge, Tag } from "./Chips";

/** Section id of the SMC setup in the brief. */
export const SETUP_SECTION_ID = "desk-setup";

/** Label (+ pulsing dot) says when; border + background say buy/sell (DIR_ROW), or `bg` when there is no direction yet. */
const WHEN: Record<EntryWhen, { row: string; bg: string; label: string }> = {
  enter: { row: "ring-1 ring-jade/40", bg: "border-jade/50 bg-jade/[0.12] hover:bg-jade/[0.18]", label: "text-jade" },
  watch: { row: "", bg: "border-gold/35 bg-gold/[0.06] hover:bg-gold/[0.1]", label: "text-gold" },
  next: { row: "", bg: "border-line bg-deck/60 hover:bg-deck", label: "text-mute" },
  running: { row: "opacity-70 hover:opacity-95", bg: "border-line bg-deck/30", label: "text-mute" },
  done: { row: "opacity-50 hover:opacity-90", bg: "border-line bg-deck/30", label: "text-mute" },
};
/** Only "enter" keeps the buy/sell tint: a missed or finished trade should not look like a signal. */
const TINTED: ReadonlySet<EntryWhen> = new Set(["enter", "watch", "next"]);

const NAME: Record<EntrySource, string> = { smc: "up.smc", london: "lb.title.london", ny: "lb.title.ny" };

function scrollTo(source: EntrySource) {
  const id = source === "smc" ? SETUP_SECTION_ID : breakoutSectionId(source);
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

interface Props {
  entries: readonly PlannedEntry[];
  digits: number;
  localTime: boolean;
}

/** Today's planned entries from every strategy, live first. A row jumps to its section. */
export default function UpcomingEntries({ entries, digits, localTime }: Props) {
  const t = useT();
  const clock = (x: number) => fmtClock(x, localTime, { hour: "numeric", minute: "2-digit" });

  return (
    <section className="border-b border-line px-4 sm:px-5 py-4" aria-labelledby="up-title">
      <h2 id="up-title" className="flex items-baseline justify-between text-[13px] font-semibold text-mute">
        {t("up.title")}
        <span className="text-[12px] font-normal tabular-nums">{entries.filter((e) => e.when !== "done" && e.when !== "running").length}</span>
      </h2>
      {entries.length === 0 ? (
        <p className="mt-2 text-[13px] text-mute">{t("up.empty")}</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {entries.map((e) => {
            const w = WHEN[e.when];
            const dir = e.dir ? t(e.dir === "bull" ? "lb.buy" : "lb.sell") : "";
            return (
              <li key={e.source}>
                <button
                  type="button"
                  onClick={() => scrollTo(e.source)}
                  className={`group w-full rounded-lg border px-3 py-2.5 text-left transition duration-150 active:scale-[0.99] ${w.row} ${e.dir && TINTED.has(e.when) ? DIR_ROW[e.dir] : w.bg}`}
                >
                  <span className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                      <span className="truncate">{t(NAME[e.source])}</span>
                      {e.source === "ny" ? <Tag tone="coral">{t("lb.loss")}</Tag> : e.untested && <Tag tone="gold">{t("lb.untested")}</Tag>}
                    </span>
                    <span className={`flex shrink-0 items-center gap-1.5 font-medium tabular-nums ${w.label}`}>
                      {e.when === "enter" && <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-jade" />}
                      {e.when === "watch" && <span aria-hidden className="size-1.5 rounded-full bg-gold" />}
                      {t(`up.when.${e.when}`)}
                      {e.from !== undefined && e.to !== undefined && e.when !== "done" && (
                        <span className="font-normal text-mute">· {t("up.window", { from: clock(e.from), to: clock(e.to) })}</span>
                      )}
                    </span>
                  </span>
                  <span className="mt-1.5 flex items-center gap-2 text-[14px] tabular-nums">
                    {e.dir && <DirBadge dir={e.dir} size="sm" />}
                    <span>
                      {t(e.text, {
                        dir,
                        price: e.price === undefined ? "" : fmt(e.price, digits),
                        high: e.high === undefined ? "" : fmt(e.high, digits),
                        low: e.low === undefined ? "" : fmt(e.low, digits),
                        until: e.until === undefined ? "" : clock(e.until),
                      })}
                    </span>
                  </span>
                  {e.away !== undefined && <span className="mt-0.5 block text-[12px] tabular-nums text-mute">{t("up.away", { d: fmt(e.away, digits) })}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

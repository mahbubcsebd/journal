"use client";

import { Check, Copy } from "lucide-react";
import { fmt } from "@/lib/desk/format";
import { useT } from "@/lib/desk/settings";
import { useCopy } from "./CopyPrice";

export type Tone = "info" | "coral" | "jade" | "gold";

const TONE: Record<Tone, { box: string; label: string; value: string; glow: string }> = {
  info: { box: "border-info/25 bg-info/10 hover:border-info/55", label: "text-info", value: "text-ink", glow: "via-info/70" },
  coral: { box: "border-coral/25 bg-coral/10 hover:border-coral/55", label: "text-coral", value: "text-coral", glow: "via-coral/70" },
  jade: { box: "border-jade/25 bg-jade/10 hover:border-jade/55", label: "text-jade", value: "text-jade", glow: "via-jade/70" },
  gold: { box: "border-gold/25 bg-gold/10 hover:border-gold/55", label: "text-gold", value: "text-gold", glow: "via-gold/70" },
};

interface TileProps {
  tone: Tone;
  label: string;
  /** what is shown */
  text: string;
  /** what is copied: a plain number MT5 accepts */
  plain: string;
  caption?: string;
  className?: string;
}

/** One coloured box; a click anywhere on it copies the number. */
export function CopyTile({ tone, label, text, plain, caption, className = "" }: TileProps) {
  const t = useT();
  const { copy, copied, failed, label: hint } = useCopy(plain);
  const c = TONE[tone];
  return (
    <button
      type="button"
      onClick={copy}
      title={hint}
      aria-label={`${label} ${text}. ${hint}`}
      className={`group relative overflow-hidden rounded-xl border px-3.5 pb-2.5 pt-3 text-left shadow-sm shadow-black/20 transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/30 focus-visible:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] ${c.box} ${className}`}
    >
      <span aria-hidden className={`pointer-events-none absolute inset-x-3 top-0 h-px bg-linear-to-r from-transparent to-transparent opacity-60 transition-opacity group-hover:opacity-100 ${c.glow}`} />
      <span className={`flex items-center justify-between gap-2 text-[12px] font-medium tracking-wide ${c.label}`}>
        {label}
        {copied ? (
          <Check aria-hidden className="size-3.5" />
        ) : (
          <Copy aria-hidden className="size-3.5 opacity-40 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
        )}
      </span>
      <span className={`mt-1 block text-[20px] font-semibold leading-tight tracking-tight tabular-nums ${c.value}`}>{text}</span>
      <span className={`mt-0.5 block truncate text-[12px] ${copied ? c.label : failed ? "text-coral" : "text-mute"}`}>
        {copied ? t("copy.done") : failed ? t("copy.failed") : (caption ?? " ")}
      </span>
      <span role="status" className="sr-only">
        {copied ? t("copy.done") : ""}
      </span>
    </button>
  );
}

interface Props {
  entry: number;
  stop: number;
  target: number;
  rr: number;
  digits: number;
  captions?: Partial<Record<"entry" | "stop" | "target" | "reward", string>>;
}

/** Entry / stop / target / reward as four coloured copy-on-click boxes. */
export default function PriceTiles({ entry, stop, target, rr, digits, captions = {} }: Props) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <CopyTile tone="info" label={t("row.entry")} text={fmt(entry, digits)} plain={entry.toFixed(digits)} caption={captions.entry} />
      <CopyTile tone="coral" label={t("row.stop")} text={fmt(stop, digits)} plain={stop.toFixed(digits)} caption={captions.stop} />
      <CopyTile tone="jade" label={t("row.target")} text={fmt(target, digits)} plain={target.toFixed(digits)} caption={captions.target} />
      <CopyTile tone="gold" label={t("row.reward")} text={`${rr.toFixed(1)} R`} plain={rr.toFixed(1)} caption={captions.reward} />
    </div>
  );
}

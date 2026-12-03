"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { fmt } from "@/lib/desk/format";
import { useT } from "@/lib/desk/settings";

const COPIED_MS = 1200;

interface Props {
  value: number;
  digits: number;
  className?: string;
}

/** Copies `plain` on demand; `copied` / `failed` flash for COPIED_MS. `label` is the matching tooltip. */
export function useCopy(plain: string) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!copied && !failed) return;
    const id = setTimeout(() => {
      setCopied(false);
      setFailed(false);
    }, COPIED_MS);
    return () => clearTimeout(id);
  }, [copied, failed]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(plain);
      setCopied(true);
    } catch {
      setFailed(true); // clipboard blocked (insecure origin or permission): the number stays selectable
    }
  }

  const label = failed ? t("copy.failed") : copied ? t("copy.done") : t("copy.hint", { x: plain });
  return { copy, copied, failed, label };
}

/** A price that copies itself on click, as a plain number MT5 accepts (no thousands separators). */
export default function CopyPrice({ value, digits, className }: Props) {
  const t = useT();
  const { copy, copied, label } = useCopy(value.toFixed(digits));
  return (
    <button
      type="button"
      onClick={copy}
      title={label}
      aria-label={label}
      className={`group -mx-1.5 inline-flex items-center gap-1.5 rounded-md px-1.5 text-left select-all transition-colors hover:bg-deck focus-visible:bg-deck ${className ?? ""}`}
    >
      <span>{fmt(value, digits)}</span>
      {copied ? (
        <Check aria-hidden className="size-3.5 text-jade" />
      ) : (
        <Copy aria-hidden className="size-3.5 text-mute opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      )}
      <span role="status" className="sr-only">
        {copied ? t("copy.done") : ""}
      </span>
    </button>
  );
}

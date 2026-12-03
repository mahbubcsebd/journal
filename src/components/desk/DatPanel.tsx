"use client";

import { MIN_CONFLUENCE, MIN_RR, type DatGroup, type DatItem, type DatResult, type DatVerdict } from "@/lib/desk/dat";
import { fmt, fmtTime, tfLabel } from "@/lib/desk/format";
import { useT, type T } from "@/lib/desk/settings";
import type { Dir, TF } from "@/lib/desk/types";
import { CheckRow } from "./BriefSections";

interface Props {
  result: DatResult;
  digits: number;
  tf: TF;
  htf: TF | null;
  localTime: boolean;
}

const GROUPS: DatGroup[] = ["D", "A", "T"];
const VERDICT_CLASS: Record<DatVerdict, string> = {
  ready: "border-jade/60 bg-jade/15 text-jade",
  wait: "border-gold/60 bg-gold/10 text-gold",
  avoid: "border-coral/60 bg-coral/15 text-coral",
};

function itemText(item: DatItem, r: DatResult, p: Props, t: T) {
  const dir: Dir = r.dir ?? "bull";
  switch (item.key) {
    case "levels":
      return item.ok
        ? t("dat.item.levels.ok", { s: fmt(r.support ?? 0, p.digits), r: fmt(r.resistance ?? 0, p.digits) })
        : t("dat.item.levels");
    case "trend":
      return r.dir ? t("dat.item.trend.ok", { tf: tfLabel(p.tf), dir: t(`word.${r.dir}`) }) : t("dat.item.trend", { tf: tfLabel(p.tf) });
    case "retrace":
      return t(`dat.item.retrace.${dir}`);
    case "confirm":
      return r.trigger
        ? t("dat.item.confirm.ok", { name: t(`pat.${r.trigger.kind}`), time: fmtTime(r.trigger.time, p.localTime) })
        : t("dat.item.confirm");
    case "timeframe":
      return t("dat.item.timeframe", { htf: p.htf ? tfLabel(p.htf) : t("dat.htf") });
    case "confluence": {
      const factors = r.trigger?.factors ?? [];
      const names = factors.map((f) => t(f === "location" ? `fac.location.${dir}` : `fac.${f}`)).join(", ");
      return t("dat.item.confluence", { n: factors.length, m: MIN_CONFLUENCE }) + (names ? ` · ${names}` : "");
    }
    case "news":
      return r.news ? t("dat.item.news.hit", { title: r.news.title }) : t("dat.item.news");
  }
}

export default function DatPanel(props: Props) {
  const t = useT();
  const { result: r, digits } = props;
  const verdict = r.verdict === "ready" ? t(`dat.verdict.ready.${r.dir ?? "bull"}`) : t(`dat.verdict.${r.verdict}`);
  const plan = r.verdict === "ready" ? r.plan : null;
  const lowRr = r.trigger && r.plan && r.plan.rr < MIN_RR;

  return (
    <section className="border-t border-line px-4 sm:px-5 py-5" aria-labelledby="dat-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="dat-title" className="text-[13px] font-semibold text-mute">
          {t("dat.title")}
        </h2>
        <span className={`rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${VERDICT_CLASS[r.verdict]}`}>{verdict}</span>
      </div>

      {GROUPS.map((g) => {
        const items = r.items.filter((x) => x.group === g);
        const done = items.every((x) => x.ok);
        return (
          <div key={g} className="mt-4 grid grid-cols-[26px_1fr] gap-x-3">
            <span aria-hidden className={`text-[24px] font-black leading-none ${done ? "text-jade" : "text-mute"}`}>
              {g}
            </span>
            <div>
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-mute">{t(`dat.group.${g}`)}</h3>
              <ul className="mt-1.5 space-y-1.5 text-[14px]">
                {items.map((item) => (
                  <CheckRow key={item.key} ok={item.ok}>
                    {itemText(item, r, props, t)}
                    {!item.ok && <span className="sr-only"> ({t("check.notMet")})</span>}
                  </CheckRow>
                ))}
              </ul>
            </div>
          </div>
        );
      })}

      {r.next && (
        <p className="mt-4 rounded-md border border-gold/40 bg-gold/10 px-3 py-2 text-[13px]">
          <span className="font-semibold text-gold">{t("dat.next")} </span>
          {t(`dat.next.${r.next}`, { dir: t(r.dir === "bear" ? "word.bearish" : "word.bullish"), htf: props.htf ? tfLabel(props.htf) : t("dat.htf") })}
        </p>
      )}

      {r.trigger && (
        <p className="mt-3 rounded-lg border border-line bg-deck/40 px-3 py-2.5 text-[13px] text-mute">
          <span className="font-semibold text-ink">{t(`pat.${r.trigger.kind}`)}: </span>
          {t(`pat.${r.trigger.kind}.desc`)}
        </p>
      )}

      {lowRr && <p className="mt-3 text-[13px] text-gold">{t("dat.rrLow", { rr: r.plan!.rr.toFixed(1) })}</p>}

      {plan && (
        <dl className="mt-4 grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1.5 rounded-md bg-deck px-3 py-3 tabular-nums">
          <dt className="text-[13px] text-mute">{t("dat.plan.entry")}</dt>
          <dd className="font-medium">{fmt(plan.entry, digits)}</dd>
          <dt className="text-[13px] text-mute">{t("dat.plan.stop")}</dt>
          <dd className="font-medium text-coral">{fmt(plan.stop, digits)}</dd>
          <dt className="text-[13px] text-mute">{t("dat.plan.target")}</dt>
          <dd className="font-medium text-jade">{fmt(plan.target, digits)}</dd>
          <dt className="text-[13px] text-mute">{t("row.reward")}</dt>
          <dd className="font-medium">{plan.rr.toFixed(1)} R</dd>
        </dl>
      )}

      <p className="mt-4 text-[12px] text-mute">{t("dat.note")}</p>
    </section>
  );
}

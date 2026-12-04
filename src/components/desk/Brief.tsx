"use client";

import { fmt, lotSize, tfLabel } from "@/lib/desk/format";
import { useSettings, useT, type T } from "@/lib/desk/settings";
import {
  TIMEFRAMES,
  type Analysis,
  type Bias,
  type OpenPosition,
  type ReactionBrief,
  type RiskGuardStatus,
  type TF,
  type Trend,
} from "@/lib/desk/types";
import { matchesSymbol } from "@/lib/desk/useAccount";
import { lightOf, type Light } from "@/lib/desk/useAlerts";
import { useSymbolInfo } from "@/lib/desk/useSymbolInfo";
import { FAR_RISK_MULT } from "@/lib/desk/setupReach";
import PriceTiles from "./PriceTiles";
import SniperPanel from "./SniperPanel";
import { BOX, DIR_SECTION, DirBadge, Tag } from "./Chips";
import { CheckRow, OpenPositionsList, Score, Section, ZoneDetail } from "./BriefSections";
import PositionRiskBanner from "./PositionRiskBanner";
import ReactionZones from "./ReactionZones";
import SetupExplain from "./SetupExplain";
import { buttonClass } from "./ui";
import { SETUP_SECTION_ID } from "./UpcomingEntries";
import { STYLE_PROVEN } from "@/lib/desk/tradeStyle";

interface Props {
  analysis: Analysis | null;
  bias: Bias | null;
  price: number | null;
  digits: number;
  tf: TF;
  minScore: number;
  selectedId: string | null;
  replay: boolean;
  positions?: OpenPosition[];
  riskGuard?: RiskGuardStatus | null;
  reaction?: ReactionBrief | null;
  onSelect(id: string | null): void;
  onTimeframe(tf: TF): void;
  onSave(): void;
  /** shown right under the setup, e.g. the D.A.T checklist */
  extra?: React.ReactNode;
  /** shown above the setup, e.g. the H4/H1/M15 alignment strip */
  top?: React.ReactNode;
  /** analysis the trade plan comes from (locked M15); defaults to `analysis` */
  plan?: Analysis | null;
  /** high-impact news close by: no new trades */
  newsBlock?: NewsBlock | null;
  /** the SMC setup is switched off (View → SMC setup) */
  hideSetup?: boolean;
}

export interface NewsBlock {
  title: string;
  /** minutes until the release; negative = minutes since */
  minutes: number;
}

export const TREND_COLOR: Record<Trend, string> = { bull: "text-jade", bear: "text-coral", neutral: "text-mute" };
const LIGHT_COLOR: Record<Light, string> = { ready: "bg-jade", wait: "bg-gold", stale: "bg-mute", avoid: "bg-coral" };

function summary(a: Analysis, price: number, digits: number, t: T) {
  const parts = [t(`sum.trend.${a.trend}`, { tf: tfLabel(a.tf) })];
  if (a.range) parts.push(t(price > a.range.eq ? "sum.premium" : "sum.discount"));
  if (a.setup) parts.push(t(a.setup.dir === "bull" ? "sum.zone.buy" : "sum.zone.sell", { d: fmt(Math.abs(price - a.setup.entry), digits) }));
  return parts.join(" ");
}

function SetupBlock({
  analysis,
  price,
  digits,
  replay,
  riskGuard,
  newsBlock,
  onSave,
}: {
  newsBlock?: NewsBlock | null;
  analysis: Analysis;
  price: number;
  digits: number;
  replay: boolean;
  riskGuard?: RiskGuardStatus | null;
  onSave(): void;
}) {
  const t = useT();
  const { s: settings } = useSettings();
  const symbolInfo = useSymbolInfo(analysis.symbol);
  const s = analysis.setup;
  const untested = !STYLE_PROVEN[settings.style];
  const base = lightOf(analysis, price);
  const { inside, gone } = base;
  const light: Light = newsBlock ? "avoid" : base.light;
  const explain = (
    <SetupExplain
      key={`${analysis.symbol}:${analysis.tf}:${settings.lang}:${replay ? analysis.lastTime : "live"}`}
      symbol={analysis.symbol}
      tf={analysis.tf}
      until={replay ? analysis.lastTime : undefined}
    />
  );

  const lightRow = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]">
      {s && <DirBadge dir={s.dir} />}
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold">
        <span className={`h-2.5 w-2.5 rounded-full ${LIGHT_COLOR[light]}`} aria-hidden />
        {t(`light.${light}`)}
      </span>
      <Tag>SMC</Tag>
      {untested && <Tag tone="gold">{t("lb.untested")}</Tag>}
      <span className="whitespace-nowrap text-[12px] text-mute">{s ? t("setup.label", { tf: tfLabel(analysis.tf), grade: s.grade }) : tfLabel(analysis.tf)}</span>
    </div>
  );

  if (!s) {
    return (
      <div className="px-4 sm:px-5 py-6">
        {lightRow}
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight">{t("setup.none")}</h1>
        <p className="mt-2 max-w-[40ch] text-mute">{t(`note.${analysis.setupNote || "no_zone"}`, { dir: t(`word.${analysis.trend}`) })}</p>
        <p className="mt-4 max-w-[44ch] text-[13px] text-mute">{summary(analysis, price, digits, t)}</p>
        {explain}
      </div>
    );
  }

  if (newsBlock) {
    const when = newsBlock.minutes >= 0 ? t("news.block.in", { n: newsBlock.minutes }) : t("news.block.ago", { n: -newsBlock.minutes });
    return (
      <div className="bg-coral/[0.08] px-4 sm:px-5 py-6">
        {lightRow}
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight">{t("news.block.title")}</h1>
        <p className="mt-2 max-w-[40ch] text-ink">{t("news.block.body", { title: newsBlock.title, when })}</p>
        <p className="mt-3 text-[13px] text-mute">
          {t(s.dir === "bull" ? "setup.buy" : "setup.sell", { price: fmt(s.entry, digits) })} · {t("news.block.later")}
        </p>
      </div>
    );
  }

  const long = s.dir === "bull";
  const far = base.far;
  const distance = fmt(Math.abs(price - s.entry), digits);
  const status = gone
    ? t("status.gone")
    : inside
      ? t("status.inside")
      : far
        ? t("status.far", { d: distance, mult: FAR_RISK_MULT })
        : t(long ? "status.above" : "status.below", { d: distance });
  const passed = s.checks.filter((c) => c.ok).length;
  const riskMoney = (settings.balance * settings.riskPct) / 100;
  const lot = lotSize(analysis.symbol, s.entry, s.stop, riskMoney, symbolInfo);

  return (
    <div className={`px-4 sm:px-5 py-6 ${far ? "" : DIR_SECTION[s.dir]}`}>
      {lightRow}
      <h1 className={`mt-2 text-[28px] font-semibold leading-tight tracking-tight ${far ? "text-mute" : ""}`}>
        {t(long ? "setup.buy" : "setup.sell", { price: fmt(s.entry, digits) })}
      </h1>
      <p className={`mt-2 max-w-[44ch] ${far ? "text-ink" : "text-mute"}`}>{status}</p>

      <div className="mt-5">
        <PriceTiles
          entry={s.entry}
          stop={s.stop}
          target={s.target}
          rr={s.rr}
          digits={digits}
          captions={{
            entry: t("row.zoneEdge"),
            stop: t("row.risk", { x: fmt(Math.abs(s.entry - s.stop), digits) }),
            target: t(`target.${s.targetKind}`),
            reward: t("row.perR"),
          }}
        />
      </div>

      <p className="mt-4 rounded-md bg-deck px-3 py-2 text-[13px] tabular-nums">
        {lot.lots >= 0.01
          ? t("lot.line", { lots: lot.lots.toFixed(2), money: fmt(lot.loss, 2), limit: fmt(riskMoney, 2), pct: settings.riskPct })
          : t("lot.tooSmall", { money: fmt(riskMoney, 2) })}
        {!lot.exact && <span className="text-mute"> {t("lot.approx")}</span>}
      </p>

      <SniperPanel setup={s} dir={s.dir} tf={tfLabel(analysis.tf)} htf={tfLabel(analysis.htf ?? "")} t={t} />

      <h2 className="mb-2 mt-6 text-[13px] font-semibold text-mute">{t("checks.count", { n: passed, m: s.checks.length })}</h2>
      <ul className="space-y-1.5">
        {s.checks.map((c) => (
          <CheckRow key={c.key} ok={c.ok}>
            <span className={c.ok ? "" : "line-through decoration-line"}>
              {t(c.key === "location" ? `check.location.${s.dir}` : `check.${c.key}`, { tf: tfLabel(analysis.tf), htf: tfLabel(analysis.htf ?? "") })}
            </span>
            {!c.ok && <span className="sr-only"> ({t("check.notMet")})</span>}
          </CheckRow>
        ))}
      </ul>

      {!replay && riskGuard?.anyLimitHit && (
        <p className="mt-4 rounded-md border border-coral/50 bg-coral/15 px-3 py-2 text-[13px] font-medium text-ink">
          {t(riskGuard.cooldownHit && !riskGuard.lossLimitHit && !riskGuard.tradesLimitHit ? "riskGuard.cooldownBrief" : "riskGuard.briefNotice")}
        </p>
      )}
      {!replay && (
        <button type="button" onClick={onSave} className={`${buttonClass} mt-5`}>
          {t("setup.save")}
        </button>
      )}
      <p className="mt-5 max-w-[44ch] text-[13px] text-mute">{summary(analysis, price, digits, t)}</p>
      {explain}
    </div>
  );
}

export default function Brief({ analysis, bias, price, digits, tf, minScore, selectedId, replay, positions, riskGuard, reaction, onSelect, onTimeframe, onSave, extra, top, plan, newsBlock, hideSetup = false }: Props) {
  const t = useT();
  if (!analysis || price === null) return <div className="px-4 sm:px-5 py-6 text-mute">{t("state.reading")}</div>;

  const openPositions = (positions ?? []).filter((p) => matchesSymbol(p.symbol, analysis.symbol));
  const selected = selectedId ? analysis.orderBlocks.find((o) => o.id === selectedId) : undefined;
  const blocks = analysis.orderBlocks
    .filter((o) => !o.mitigated && (o.score >= minScore || o.id === selectedId))
    .map((o) => ({ ...o, distance: price > o.top ? price - o.top : price < o.bottom ? o.bottom - price : 0 }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 6);
  const pools = analysis.liquidity.filter((l) => !l.swept).sort((a, b) => b.price - a.price);
  const lastEvent = analysis.events[analysis.events.length - 1];

  return (
    <div>
      {!replay && <PositionRiskBanner positions={openPositions} symbol={analysis.symbol} />}
      {top}
      {!hideSetup && (
        <div id={SETUP_SECTION_ID} className="scroll-mt-4">
          <SetupBlock analysis={plan ?? analysis} price={price} digits={digits} replay={replay} riskGuard={riskGuard} newsBlock={replay ? null : newsBlock} onSave={onSave} />
        </div>
      )}
      {extra}

      {!replay && openPositions.length > 0 && (
        <Section title={t("acct.positions")}>
          <OpenPositionsList positions={openPositions} />
        </Section>
      )}

      {selected && <ZoneDetail ob={selected} digits={digits} onClose={() => onSelect(null)} />}

      {!replay && (
        <Section title={t("sec.trend")}>
          <div className="grid grid-cols-5 gap-1.5">
            {TIMEFRAMES.map((x) => {
              const trend = bias?.[x] ?? "neutral";
              return (
                <button
                  key={x}
                  type="button"
                  onClick={() => onTimeframe(x)}
                  aria-pressed={x === tf}
                  className={`rounded-md px-1 py-2 text-center transition-colors hover:bg-deck ${x === tf ? "bg-deck ring-1 ring-line" : ""}`}
                >
                  <span className="block text-[12px] text-mute">{tfLabel(x)}</span>
                  <span className={`block text-[13px] font-semibold ${TREND_COLOR[trend]}`}>{t(`trend.${trend}`)}</span>
                </button>
              );
            })}
          </div>
          {lastEvent && (
            <p className="mt-3 text-[13px] text-mute">
              {t("latest.event", {
                tf: tfLabel(tf),
                dir: t(lastEvent.dir === "bull" ? "word.bullish" : "word.bearish"),
                type: t(lastEvent.type === "CHoCH" ? "word.choch" : "word.bos"),
                price: fmt(lastEvent.price, digits),
              })}
            </p>
          )}
        </Section>
      )}

      {!replay && (
        <Section title={t("sec.reaction")}>
          <ReactionZones brief={reaction ?? null} digits={digits} />
        </Section>
      )}

      {analysis.smt && (
        <Section title={t("sec.smt")}>
          <p className={`${BOX} text-[14px] text-ink ${analysis.smt.dir === "bull" ? "border-jade/40 bg-jade/10" : "border-coral/40 bg-coral/10"}`}>
            {t(analysis.smt.dir === "bull" ? "smt.bull" : "smt.bear", {
              symbol: analysis.symbol,
              peer: analysis.smt.peer,
              p1: fmt(analysis.smt.primaryFrom, digits),
              p2: fmt(analysis.smt.primaryTo, digits),
              q1: fmt(analysis.smt.peerFrom, Math.abs(analysis.smt.peerTo) > 20 ? 2 : 5),
              q2: fmt(analysis.smt.peerTo, Math.abs(analysis.smt.peerTo) > 20 ? 2 : 5),
            })}
          </p>
        </Section>
      )}

      {analysis.asia && (
        <Section title={t("sec.asia")}>
          <dl className="grid grid-cols-2 gap-x-4 tabular-nums">
            {(["low", "high"] as const).map((side) => (
              <div key={side} className={analysis.judas?.side === side ? "opacity-60" : ""}>
                <dt className="text-[12px] text-mute">{t(`asia.${side}`)}</dt>
                <dd className="text-[18px] font-medium text-gold">{fmt(analysis.asia![side], digits)}</dd>
              </div>
            ))}
          </dl>
          {analysis.judas ? (
            <p className={`mt-3 ${BOX} text-[14px] text-ink ${analysis.judas.dir === "bull" ? "border-jade/40 bg-jade/10" : "border-coral/40 bg-coral/10"}`}>
              {t(`judas.${analysis.judas.side}`, { extreme: fmt(analysis.judas.extreme, digits) })}
            </p>
          ) : (
            <p className="mt-3 text-[13px] text-mute">{t("judas.none")}</p>
          )}
        </Section>
      )}

      <Section title={t("sec.blocks")}>
        {blocks.length === 0 ? (
          <p className="text-mute">{t("blocks.none")}</p>
        ) : (
          <ul className="-mx-2 space-y-0.5">
            {blocks.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  onClick={() => onSelect(o.id === selectedId ? null : o.id)}
                  aria-pressed={o.id === selectedId}
                  className={`relative grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 rounded-md px-2 py-1.5 text-left tabular-nums hover:bg-deck ${
                    o.id === selectedId ? "bg-deck" : ""
                  }`}
                >
                  <span className={`h-2.5 w-2.5 rounded-sm ${o.dir === "bull" ? "bg-jade" : "bg-coral"}`} aria-hidden />
                  <span>
                    <span className="sr-only">{t(o.dir === "bull" ? "zone.title.bull" : "zone.title.bear")} </span>
                    {fmt(o.bottom, digits)} – {fmt(o.top, digits)}
                    <span className="ml-2 text-[13px] text-mute">
                      {o.distance === 0 ? t("blocks.inside") : t("blocks.away", { d: fmt(o.distance, digits) })}
                    </span>
                  </span>
                  <Score value={o.score} label={t("zone.score", { n: o.score })} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {blocks.length > 0 && <p className="mt-2 text-[13px] text-mute">{t("blocks.hint")}</p>}
      </Section>

      <Section title={t("sec.liquidity")}>
        {pools.length === 0 ? (
          <p className="text-mute">{t("liq.none")}</p>
        ) : (
          <ul className="space-y-1.5 tabular-nums">
            {pools.map((l, i) => {
              const crossing = l.price >= price && (i === pools.length - 1 || pools[i + 1].price < price);
              return (
                <li key={l.id}>
                  <div className="grid grid-cols-[1fr_auto] gap-x-3">
                    <span>
                      <span className="text-gold">{fmt(l.price, digits)}</span>
                      <span className="ml-2 text-[13px] text-mute">{t(l.kind === "SWING" ? `liq.SWING.${l.side}` : `liq.${l.kind}`)}</span>
                    </span>
                    <span className="text-[13px] text-mute">{fmt(Math.abs(l.price - price), digits)}</span>
                  </div>
                  {crossing && (
                    <div className="my-2 flex items-center gap-2 text-[12px] text-mute">
                      <span className="h-px flex-1 bg-line" />
                      {t("liq.price", { price: fmt(price, digits) })}
                      <span className="h-px flex-1 bg-line" />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <p className="border-t border-line px-4 sm:px-5 py-5 text-[13px] text-mute">{t("disclaimer")}</p>
    </div>
  );
}

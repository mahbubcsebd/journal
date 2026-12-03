"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { detectPatterns } from "@/lib/desk/candlePatterns";
import { captureChartBlob, captureChartDataUrl } from "@/lib/desk/chartImage";
import { confirmEntry, withPrice } from "@/lib/desk/confirmEntry";
import { evaluateDat, withContext } from "@/lib/desk/dat";
import { preTradeChecks, spreadShare } from "@/lib/desk/positionRisk";
import { buildSnapshot } from "@/lib/desk/tradeSnapshot";
import { mtfAlign, PLAN_TF } from "@/lib/desk/mtfAlign";
import { usePlanFeed } from "@/lib/desk/usePlanFeed";
import type { DrawingTool } from "@/lib/desk/drawings";
import { api, downloadFile, fmtTime, tfLabel } from "@/lib/desk/format";
import { PRO_LAYERS, SIMPLE_LAYERS, useSettings, useT, type Layers } from "@/lib/desk/settings";
import { breakoutSlot, isBreakoutLive, orderBreakouts, sessionBreakout, type BreakoutKind, type SessionBreakout } from "@/lib/desk/londonBreakout";
import { upcomingEntries } from "@/lib/desk/upcomingEntries";
import { BOX, BOX_TONE } from "./Chips";
import { isTradeStyle, STYLE_BREAKOUTS, STYLE_PLAN_TF, STYLE_PROVEN, TRADE_STYLES } from "@/lib/desk/tradeStyle";
import { useBreakoutAlert } from "@/lib/desk/useBreakoutAlert";
import { TF_SECONDS, TIMEFRAMES, type Analysis, type Candle, type EconomicEvent, type OpenPosition, type PriceAlert, type RiskGuardStatus, type TF, type TradeSnapshot } from "@/lib/desk/types";
import { useConfirmAlert } from "@/lib/desk/useConfirmAlert";
import { usePositionRisks } from "@/lib/desk/usePositionRisks";
import { useSpread } from "@/lib/desk/useSpread";
import { useSymbolDrawings } from "@/lib/desk/useDrawings";
import type { FeedHandlers, FeedState } from "@/lib/desk/useFeed";
import { useNowSec } from "@/lib/desk/useNews";
import AlignStrip from "./AlignStrip";
import Brief, { type NewsBlock } from "./Brief";
import Chart, { type ChartHandle } from "./Chart";
import BreakoutPanel from "./BreakoutPanel";
import UpcomingEntries from "./UpcomingEntries";
import ConfirmEntryPanel from "./ConfirmEntryPanel";
import PreTradeChecklist from "./PreTradeChecklist";
import DatPanel from "./DatPanel";
import DrawingToolbar from "./DrawingToolbar";
import HtfPane, { higherTimeframes, htfFor } from "./HtfPane";
import SaveTradeDialog, { type SaveDraft } from "./SaveTradeDialog";
import { Combobox } from "@/components/ui/combobox";
import { DeskMenu, deskTriggerClass } from "./DeskMenu";
import { buttonClass } from "./ui";

const SIMPLE_KEYS: (keyof Layers)[] = ["patterns", "blocks", "structure", "liquidity"];
const PRO_KEYS: (keyof Layers)[] = ["patterns", "blocks", "structure", "liquidity", "fvg", "range", "sessions", "levels", "ote", "breakers", "swings"];
const REPLAY_MIN = 120;
/** Closed candles scanned for a confirmation entry; the zone touch must be recent anyway. */
const CONFIRM_SCAN = 300;
/** Fixed English tag on saved breakout trades, so they can be found in any UI language. */
const BREAKOUT_NOTE: Record<BreakoutKind, string> = { london: "London breakout", ny: "New York breakout" };
const BREAKOUT_KINDS: readonly BreakoutKind[] = ["london", "ny"];

interface Props {
  active: boolean;
  feed: FeedState;
  positions: OpenPosition[];
  alerts?: PriceAlert[];
  riskGuard?: RiskGuardStatus | null;
  newsEvents?: readonly EconomicEvent[];
  onHandlers(h: FeedHandlers | null): void;
  toast(text: string): void;
}

interface Replay {
  candles: Candle[];
  index: number;
  analysis: Analysis | null;
  playing: boolean;
}

const NO_POSITIONS: OpenPosition[] = [];

export default function ChartScreen({ active, feed, positions, alerts, riskGuard, newsEvents, onHandlers, toast }: Props) {
  const { s, set } = useSettings();
  const t = useT();
  const chart = useRef<ChartHandle>(null);
  const candles = useRef<Candle[]>([]);
  const replayOn = useRef(false);
  // Closed candles only: the forming candle can still change shape.
  const [closed, setClosed] = useState<Candle[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawingTool, setDrawingTool] = useState<DrawingTool>("select");
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [full, setFull] = useState(false);
  const [savingShot, setSavingShot] = useState<SaveDraft | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const { drawings, addDrawing, deleteDrawing, clearDrawings } = useSymbolDrawings(s.symbol);

  // Live candles go straight into the chart; replay freezes the chart but keeps collecting them.
  useEffect(() => {
    onHandlers({
      onSnapshot(list, digits) {
        candles.current = list.slice();
        setClosed(list.slice(0, -1));
        replayOn.current = false;
        setReplay(null);
        setSelectedId(null);
        chart.current?.setData(list, digits);
      },
      onTick(k) {
        const a = candles.current;
        const last = a[a.length - 1];
        if (last && k.time === last.time) a[a.length - 1] = k;
        else if (!last || k.time > last.time) {
          a.push(k);
          setClosed(a.slice(0, -1));
        }
        if (!replayOn.current) chart.current?.update(k);
      },
    });
    return () => onHandlers(null);
  }, [onHandlers]);

  // ---- Replay ----------------------------------------------------------------
  const replayIndex = replay?.index;
  const replayCandles = replay?.candles;
  useEffect(() => {
    if (replayIndex === undefined || !replayCandles) return;
    const list = replayCandles.slice(0, replayIndex + 1);
    const until = list[list.length - 1]?.time;
    if (!until) return;
    chart.current?.setData(list, feed.digits);
    let stale = false;
    api<{ analysis: Analysis }>(`/api/analysis?symbol=${s.symbol}&tf=${s.tf}&until=${until}`)
      .then((r) => {
        if (!stale) setReplay((cur) => (cur && cur.index === replayIndex ? { ...cur, analysis: r.analysis } : cur));
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [replayIndex, replayCandles, feed.digits, s.symbol, s.tf]);

  const playing = replay?.playing ?? false;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setReplay((cur) => {
        if (!cur) return cur;
        const end = cur.candles.length - 2;
        return cur.index >= end ? { ...cur, playing: false } : { ...cur, index: cur.index + 1 };
      });
    }, 700);
    return () => clearInterval(timer);
  }, [playing]);

  const startReplay = () => {
    const snap = candles.current.slice();
    if (snap.length < REPLAY_MIN + 20) return;
    replayOn.current = true;
    setSelectedId(null);
    setReplay({ candles: snap, index: Math.max(REPLAY_MIN, snap.length - 150), analysis: null, playing: false });
  };
  const exitReplay = useCallback(() => {
    replayOn.current = false;
    setReplay(null);
    setSelectedId(null);
    chart.current?.setData(candles.current, feed.digits);
  }, [feed.digits]);
  const step = (d: number) =>
    setReplay((cur) => cur && { ...cur, playing: false, index: Math.min(cur.candles.length - 2, Math.max(REPLAY_MIN, cur.index + d)) });

  // ---- Toolbar actions ---------------------------------------------------------
  const screenshot = () => {
    const shot = chart.current?.screenshot();
    if (!shot) return;
    void captureChartBlob(shot).then((blob) => blob && downloadFile(`${s.symbol}-${s.tf}.png`, blob));
  };

  const setTf = useCallback((tf: TF) => set({ tf }), [set]);
  const briefOpen = s.briefOpen;
  const toggleBrief = useCallback(() => set({ briefOpen: !briefOpen }), [set, briefOpen]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      // Keys 1-9 pick the first nine timeframes, 0 the tenth.
      const slot = e.key === "0" ? 10 : n;
      if (slot >= 1 && slot <= TIMEFRAMES.length) setTf(TIMEFRAMES[slot - 1]);
      else if (e.key === "f") setFull((v) => !v);
      else if (e.key === "b") toggleBrief();
      else if ((e.key === "Delete" || e.key === "Backspace") && selectedDrawingId) {
        deleteDrawing(selectedDrawingId);
        setSelectedDrawingId(null);
      } else if (e.key === "Escape") {
        setFull(false);
        setDrawingTool("select");
        setHasDraft(false);
        setSelectedDrawingId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, setTf, selectedDrawingId, deleteDrawing, toggleBrief]);

  const analysis = replay ? replay.analysis : feed.analysis;
  const price = replay ? (replay.candles[replay.index]?.close ?? null) : feed.price;
  const keys = s.mode === "simple" ? SIMPLE_KEYS : PRO_KEYS;
  const now = useNowSec();

  const patternCandles = useMemo(() => (replay ? replay.candles.slice(0, replay.index + 1) : closed), [replay, closed]);
  const rawPatterns = useMemo(() => detectPatterns(patternCandles), [patternCandles]);
  const patterns = useMemo(() => (analysis ? withContext(rawPatterns, analysis) : []), [rawPatterns, analysis]);

  // Locked plan: entry, stop and target always come from the M15 trigger timeframe (D.A.T),
  // so switching the chart timeframe changes the view, not the trade.
  const styleTf = STYLE_PLAN_TF[s.style] ?? PLAN_TF;
  const locked = s.lockPlan && !replay && s.tf !== styleTf;
  const planFeed = usePlanFeed(s.symbol, styleTf, locked && active);
  const planAnalysis = locked ? planFeed.analysis : analysis;
  const planCandles = locked ? planFeed.closed : patternCandles;
  const planTf = locked ? styleTf : s.tf;
  const planRawPatterns = useMemo(() => (locked ? detectPatterns(planCandles) : rawPatterns), [locked, planCandles, rawPatterns]);
  const planPatterns = useMemo(
    () => (locked ? (planAnalysis ? withContext(planRawPatterns, planAnalysis) : []) : patterns),
    [locked, planAnalysis, planRawPatterns, patterns],
  );
  const dat = useMemo(
    () =>
      planAnalysis && price !== null
        ? evaluateDat({ analysis: planAnalysis, patterns: planPatterns, closedCount: planCandles.length, price, events: replay ? [] : (newsEvents ?? []), now: replay ? 0 : now })
        : null,
    [planAnalysis, planPatterns, planCandles.length, price, replay, newsEvents, now],
  );

  // Confirmation entry for the SMC setup: status on candle close, plan on every price.
  // View → SMC setup off: no setup anywhere (brief, chart lines, alerts), breakouts stay.
  const setup = s.showSmc ? (planAnalysis?.setup ?? null) : null;
  const align = mtfAlign(replay ? null : feed.bias, setup?.dir ?? null);
  const zoneSince = (setup && planAnalysis?.orderBlocks.find((o) => o.id === setup.obId)?.createdTime) ?? 0;
  const confirmBase = useMemo(
    () => (setup && s.entryMode === "confirm" ? confirmEntry(setup, planCandles.slice(-CONFIRM_SCAN), zoneSince) : null),
    [setup, s.entryMode, planCandles, zoneSince],
  );
  const confirm = useMemo(
    () => (confirmBase && setup && price !== null ? withPrice(confirmBase, setup, price) : confirmBase),
    [confirmBase, setup, price],
  );
  const newsBlock: NewsBlock | null =
    dat?.news && now > 0 ? { title: dat.news.title, minutes: Math.round((dat.news.timestamp - now) / 60) } : null;
  const confirmed = s.entryMode === "confirm" && confirm?.status === "confirmed" && confirm.plan !== null;

  const entry = confirm?.plan?.entry ?? setup?.entry ?? 0;
  const stop = confirm?.plan?.stop ?? setup?.stop ?? 0;
  const spread = useSpread(s.symbol, active && !replay && setup !== null);
  const share = spreadShare(spread, entry, stop);
  const { overRisk } = usePositionRisks(replay ? NO_POSITIONS : positions, analysis?.symbol ?? s.symbol);
  const preItems =
    planAnalysis && setup
      ? preTradeChecks({
          trend: planAnalysis.trend,
          htfTrend: planAnalysis.htfTrend,
          setupDir: setup.dir,
          confirmed,
          overRisk,
          newsNear: newsBlock !== null,
          spreadShare: share,
          mtfAligned: replay ? undefined : align.state === "aligned",
        })
      : [];
  useConfirmAlert({ symbol: s.symbol, tf: planTf, setup, confirm, digits: feed.digits, muted: Boolean(replay) || newsBlock !== null, push: toast });

  // Session breakouts run on the plan candles; in replay "now" is the end of the replayed candle.
  const boNow = replay ? (replay.candles[replay.index]?.time ?? 0) + TF_SECONDS[planTf] : now;
  const londonBo = useMemo(() => sessionBreakout("london", planCandles, planTf, boNow), [planCandles, planTf, boNow]);
  const nyBo = useMemo(() => sessionBreakout("ny", planCandles, planTf, boNow), [planCandles, planTf, boNow]);
  const withBreakouts = STYLE_BREAKOUTS[s.style] ?? true;
  const breakouts = useMemo(
    () => (withBreakouts ? [londonBo, nyBo].filter((b): b is SessionBreakout => b !== null) : []),
    [withBreakouts, londonBo, nyBo],
  );
  // A breakout in its trade window moves to the top of the brief, right under the entries list.
  const ordered = orderBreakouts(breakouts);
  const liveBreakouts = ordered.filter(isBreakoutLive);
  const otherBreakouts = ordered.filter((b) => !isBreakoutLive(b));
  // Say why breakouts are missing instead of silently hiding them.
  const breakoutsHidden: "style" | "tf" | null = !withBreakouts ? "style" : breakoutSlot("london", planTf, boNow) === null ? "tf" : null;
  const boMuted = Boolean(replay) || newsBlock !== null;
  useBreakoutAlert({ symbol: s.symbol, read: withBreakouts ? londonBo : null, digits: feed.digits, muted: boMuted, push: toast });
  useBreakoutAlert({ symbol: s.symbol, read: withBreakouts ? nyBo : null, digits: feed.digits, muted: boMuted, push: toast });
  const entries = useMemo(
    () =>
      upcomingEntries({
        setup,
        confirm,
        breakouts,
        slots: withBreakouts ? BREAKOUT_KINDS.map((k) => breakoutSlot(k, planTf, boNow)).filter((x) => x !== null) : [],
        price,
        now: boNow,
        smcUntested: !STYLE_PROVEN[s.style],
      }),
    [setup, confirm, breakouts, withBreakouts, planTf, boNow, price, s.style],
  );
  const openBreakoutSave = (read: SessionBreakout) => {
    const trade = read.status === "open" ? read.trade : null;
    if (!trade) return;
    const shot = chart.current?.screenshot();
    const round = (v: number) => Number(v.toFixed(feed.digits));
    setSavingShot({
      chartImage: shot ? captureChartDataUrl(shot) : null,
      setup: { dir: trade.dir, grade: null, entry: round(trade.entry), stop: round(trade.stop), target: round(trade.target) },
      note: BREAKOUT_NOTE[read.kind],
    });
  };

  const openSave = () => {
    const live = (locked ? planFeed.analysis : feed.analysis)?.setup;
    if (!live) return;
    const shot = chart.current?.screenshot();
    const plan = confirmed ? confirm?.plan : null;
    const round = (v: number) => Number(v.toFixed(feed.digits));
    setSavingShot({
      chartImage: shot ? captureChartDataUrl(shot) : null,
      setup: plan ? { ...live, entry: round(plan.entry), stop: round(plan.stop), target: round(plan.target) } : live,
      snapshot: buildSnapshot({ entryMode: s.entryMode, items: preItems, dat, spreadShare: share }) satisfies TradeSnapshot,
    });
  };

  const setupLines = useMemo(() => {
    if (!setup) return locked || !s.showSmc ? null : undefined;
    if (!confirm) return locked ? { entry: setup.entry, stop: setup.stop, target: setup.target } : undefined;
    if (confirm.plan) return { entry: confirm.plan.entry, stop: confirm.plan.stop, target: confirm.plan.target };
    return confirm.status === "touch" || confirm.status === "waiting" ? { entry: null, stop: setup.stop, target: setup.target } : null;
  }, [setup, confirm, locked, s.showSmc]);
  // The higher timeframe is live, so it is hidden in replay where it would show the future.
  const canSplit = higherTimeframes(s.tf).length > 0;
  const showSplit = s.split && canSplit && !replay;

  const renderBreakout = (b: SessionBreakout) => (
    <BreakoutPanel
      key={b.kind}
      symbol={s.symbol}
      read={b}
      digits={feed.digits}
      localTime={s.localTime}
      blocked={newsBlock !== null}
      onSave={replay ? undefined : () => openBreakoutSave(b)}
    />
  );

  return (
    <div
      className={
        active
          ? `grid min-h-0 flex-1 lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden ${briefOpen ? "lg:grid-cols-[minmax(0,1fr)_380px]" : "lg:grid-cols-[minmax(0,1fr)]"}`
          : "hidden"
      }
    >
      <main className={full ? "fixed inset-0 z-40 flex flex-col bg-water" : "flex min-h-0 flex-col lg:overflow-hidden"}>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 lg:px-5">
          <Combobox
            aria-label={t("label.style")}
            value={s.style}
            onValueChange={(v) => {
              if (isTradeStyle(v)) set({ style: v, tf: STYLE_PLAN_TF[v] });
            }}
            options={TRADE_STYLES.map((x) => ({ value: x, label: t(`style.${x}`), hint: t(`style.${x}.hint`) }))}
            searchable={false}
            className={`${deskTriggerClass} w-auto min-w-24 shadow-none`}
            contentClassName="dark w-64 min-w-0"
          />
          <Combobox
            aria-label={t("label.timeframe")}
            value={s.tf}
            onValueChange={(v) => setTf(v as TF)}
            options={TIMEFRAMES.map((x) => ({ value: x, label: tfLabel(x) }))}
            searchable={false}
            className={`${deskTriggerClass} w-auto min-w-20 shadow-none`}
            contentClassName="dark w-44 min-w-0"
          />
          <Combobox
            aria-label={t("label.mode")}
            value={s.mode}
            onValueChange={(v) => {
              const mode = v === "pro" ? "pro" : "simple";
              set({ mode, layers: mode === "simple" ? SIMPLE_LAYERS : PRO_LAYERS });
            }}
            options={[
              { value: "simple", label: t("mode.simple") },
              { value: "pro", label: t("mode.pro") },
            ]}
            className={`${deskTriggerClass} w-auto min-w-20 shadow-none`}
            contentClassName="dark w-44 min-w-0"
          />
          <DeskMenu
            label={t("label.layers")}
            badge={`${keys.filter((k) => s.layers[k]).length}/${keys.length}`}
            groups={[
              keys.map((key) => ({
                key,
                label: t(`layer.${key}`),
                checked: s.layers[key],
                onSelect: () => set({ layers: { ...s.layers, [key]: !s.layers[key] } }),
              })),
            ]}
          />
          <Combobox
            aria-label={t("label.quality")}
            value={String(s.minScore)}
            onValueChange={(v) => set({ minScore: Number(v) === 4 ? 4 : Number(v) === 3 ? 3 : 0 })}
            options={[
              { value: "0", label: `${t("label.quality")}: ${t("quality.all")}` },
              { value: "3", label: `${t("label.quality")}: 3+` },
              { value: "4", label: `${t("label.quality")}: 4+` },
            ]}
            className={`${deskTriggerClass} w-auto shadow-none`}
            contentClassName="dark w-52 min-w-0"
          />
          {s.lockPlan && s.tf !== styleTf && (
            <span className="rounded-md border border-gold/40 px-2 py-1 text-[12px] font-semibold text-gold" title={t("action.lockPlan.hint", { tf: tfLabel(styleTf) })}>
              {t("action.lockPlan", { tf: tfLabel(styleTf) })}
            </span>
          )}
          <div className="ml-auto">
            <DeskMenu
              label={t("label.view")}
              align="end"
              groups={[
                [
                  ...(canSplit && !replay ? [{ key: "split", label: t("action.split"), checked: s.split, onSelect: () => set({ split: !s.split }) }] : []),
                  { key: "smc", label: t("action.smc"), hint: t("action.smc.hint"), checked: s.showSmc, onSelect: () => set({ showSmc: !s.showSmc }) },
                  { key: "lock", label: t("action.lockPlan", { tf: tfLabel(styleTf) }), hint: t("action.lockPlan.hint", { tf: tfLabel(styleTf) }), checked: s.lockPlan, onSelect: () => set({ lockPlan: !s.lockPlan }) },
                  { key: "brief", label: t("action.brief.show"), hint: t("action.brief.key"), checked: briefOpen, onSelect: toggleBrief },
                  { key: "full", label: t("action.full"), checked: full, onSelect: () => setFull((v) => !v) },
                ],
                [
                  ...(!replay ? [{ key: "replay", label: t("action.replay"), onSelect: startReplay }] : []),
                  { key: "shot", label: t("action.screenshot"), onSelect: screenshot },
                ],
              ]}
            />
          </div>
        </div>

        <DrawingToolbar
          tool={drawingTool}
          hasDraft={hasDraft}
          selectedId={selectedDrawingId}
          count={drawings.length}
          onTool={(next) => {
            setDrawingTool(next);
            setHasDraft(false);
            if (next !== "select") setSelectedDrawingId(null);
          }}
          onDelete={() => {
            if (!selectedDrawingId) return;
            deleteDrawing(selectedDrawingId);
            setSelectedDrawingId(null);
          }}
          onClear={() => {
            clearDrawings();
            setSelectedDrawingId(null);
            setHasDraft(false);
          }}
        />

        {replay && (
          <div className="flex flex-wrap items-center gap-2 border-y border-line bg-hull px-4 py-2 lg:px-5">
            <span className="text-[13px] font-semibold text-gold">{t("replay.on")}</span>
            <button type="button" className={buttonClass} onClick={() => step(-1)} aria-label={t("replay.back")}>
              ◀
            </button>
            <button type="button" className={buttonClass} onClick={() => setReplay((cur) => cur && { ...cur, playing: !cur.playing })}>
              {t(replay.playing ? "replay.pause" : "replay.play")}
            </button>
            <button type="button" className={buttonClass} onClick={() => step(1)} aria-label={t("replay.forward")}>
              ▶
            </button>
            <input
              type="range"
              aria-label={t("replay.position")}
              className="min-w-[120px] flex-1 accent-[#e5b84b]"
              min={REPLAY_MIN}
              max={Math.max(REPLAY_MIN, replay.candles.length - 2)}
              value={replay.index}
              onChange={(e) => setReplay((cur) => cur && { ...cur, playing: false, index: Number(e.target.value) })}
            />
            <span className="text-[13px] tabular-nums text-mute">{fmtTime(replay.candles[replay.index]?.time ?? 0, s.localTime)}</span>
            <button type="button" className={buttonClass} onClick={exitReplay}>
              {t("replay.exit")}
            </button>
          </div>
        )}

        <div
          className={`grid ${
            showSplit ? "grid-rows-2 lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]" : "grid-rows-[minmax(0,1fr)]"
          } ${full ? "min-h-0 flex-1" : showSplit ? "h-[96svh] min-h-[600px] lg:h-auto lg:min-h-0 lg:flex-1" : "h-[58svh] min-h-[340px] lg:h-auto lg:min-h-0 lg:flex-1"}`}
        >
          {showSplit && <HtfPane tf={htfFor(s.tf, s.splitTf)} mainTf={s.tf} positions={replay ? [] : positions} />}
          <div className="relative min-h-0">
            <Chart
              ref={chart}
              symbol={s.symbol}
              analysis={analysis}
              reaction={replay ? null : feed.reaction}
              layers={s.layers}
              minScore={s.minScore}
              selectedId={selectedId}
              localTime={s.localTime}
              positions={replay ? [] : positions}
              alerts={replay ? [] : alerts}
              patterns={patterns}
              setupLines={setupLines}
              breakouts={breakouts}
              drawings={drawings}
              drawingTool={drawingTool}
              selectedDrawingId={selectedDrawingId}
              onSelect={setSelectedId}
              onSelectDrawing={setSelectedDrawingId}
              onAddDrawing={(d) => {
                addDrawing(d);
                setDrawingTool("select");
                setSelectedDrawingId(d.id);
              }}
              onDraftChange={setHasDraft}
            />
            {showSplit && (
              <span className="absolute left-3 top-2 z-10 rounded-md border border-line bg-hull/90 px-2.5 py-1 text-[13px] font-semibold shadow-md shadow-black/30">
                {tfLabel(s.tf)}
              </span>
            )}
            {feed.status !== "live" && (
              <div className="absolute inset-0 grid place-items-center bg-water/80 p-6 text-center">
                <p className="max-w-[46ch] text-mute">
                  {feed.status === "error" ? feed.error : t(feed.status === "offline" ? "state.offline" : feed.status === "stale" ? "state.stale" : "state.loading")}
                </p>
              </div>
            )}
          </div>
        </div>
      </main>

      <aside
        id="desk-brief"
        className={`brief-scroll relative min-h-0 border-t border-line bg-hull lg:overflow-y-auto lg:border-l lg:border-t-0 ${briefOpen ? "" : "lg:hidden"}`}
      >
        <Brief
          analysis={analysis}
          bias={feed.bias}
          price={price}
          digits={feed.digits}
          tf={s.tf}
          minScore={s.minScore}
          selectedId={selectedId}
          replay={Boolean(replay)}
          positions={positions}
          riskGuard={riskGuard}
          reaction={replay ? null : feed.reaction}
          onSelect={setSelectedId}
          onTimeframe={setTf}
          newsBlock={newsBlock}
          plan={locked ? (planAnalysis ?? null) : undefined}
          hideSetup={!s.showSmc}
          top={
            <>
              <UpcomingEntries entries={entries} digits={feed.digits} localTime={s.localTime} />
              {liveBreakouts.map(renderBreakout)}
              {!replay && s.showSmc && s.style === "intraday" && <AlignStrip align={align} planTf={locked ? PLAN_TF : null} onTimeframe={setTf} />}
            </>
          }
          extra={
            <>
              {setup && planAnalysis && (
                <PreTradeChecklist
                  analysis={planAnalysis}
                  setup={setup}
                  entry={entry}
                  stop={stop}
                  items={preItems}
                  spreadShare={share}
                  newsTitle={newsBlock?.title ?? null}
                />
              )}
              {otherBreakouts.map(renderBreakout)}
              {breakoutsHidden && !replay && (
                <section className="border-t border-line px-4 py-4 sm:px-5">
                  <p className={`flex flex-wrap items-center justify-between gap-2 text-[13px] ${BOX} ${BOX_TONE.mute}`}>
                    <span>{t(`lb.hidden.${breakoutsHidden}`)}</span>
                    <button
                      type="button"
                      onClick={() => (breakoutsHidden === "style" ? set({ style: "intraday", tf: STYLE_PLAN_TF.intraday }) : setTf("M15"))}
                      className="shrink-0 rounded-md border border-gold/40 px-2.5 py-1 font-semibold text-gold transition-colors hover:bg-gold/10"
                    >
                      {t(`lb.show.${breakoutsHidden}`)}
                    </button>
                  </p>
                </section>
              )}
              {setup && <ConfirmEntryPanel symbol={s.symbol} setup={setup} confirm={confirm} digits={feed.digits} blocked={newsBlock !== null} />}
              {dat && s.showSmc && <DatPanel result={dat} digits={feed.digits} tf={planTf} htf={planAnalysis?.htf ?? null} localTime={s.localTime} />}
            </>
          }
          onSave={openSave}
        />
      </aside>

      {savingShot && (
        <SaveTradeDialog
          symbol={s.symbol}
          tf={planTf}
          setup={savingShot.setup}
          chartImage={savingShot.chartImage}
          snapshot={savingShot.snapshot}
          note={savingShot.note}
          onClose={() => setSavingShot(null)}
          onSaved={() => {
            setSavingShot(null);
            toast(t("save.done"));
          }}
        />
      )}
    </div>
  );
}

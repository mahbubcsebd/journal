# Reaction Zones — Design

Answers one question on the chart: **"Price is falling (or rising). Where is it most likely to turn, and how far can it go first?"**

The answer is a ranked list of zones above and below the current price. Each zone carries a reaction probability measured on this market's own history, with its sample size. It is a probability, never a forecast of an exact price.

## 1. What the trader sees

For the selected symbol and timeframe, in the Brief:

| Field | Example | Meaning |
|---|---|---|
| Zone | `H1 bullish OB + EQL` 4012.4–4015.1 | One zone, or several that overlap, merged into a cluster |
| Distance | 1.8 ATR below | How far price is from the near edge |
| Reaction | **64%** (n = 87, 54–73%) | Share of past touches that bounced at least 1 ATR before the zone failed |
| Reach | 71% | Chance today's range extends that far, from the daily-range history |
| Depth | median 40% into the zone | How deep price usually goes before turning |
| Run | median 2.3 ATR | How far the bounce usually travels |

Plus one **ADR meter**: how much of the average daily range is already used, and the projected day low and high.

Zones with fewer than 30 past touches show "not enough data" and no percentage.

## 2. Method: a zone-touch event study

This is not a trade backtest. It measures what price did every time it came back to a zone, whether or not a setup existed.

### 2.1 Replay
Walk the candles bar by bar, as `backtest()` does in `server/src/backtest.ts`, and call `analyze()` on the trailing window at every bar. A zone exists only from the bar where `analyze()` first returns it, so nothing is known before it could have been known live.

Zones followed, all already produced by `engine.ts`:

| Group | Source field | Band used |
|---|---|---|
| Order block | `orderBlocks` (unmitigated) | `top`–`bottom` |
| Fair value gap | `fvgs` (unmitigated) | `top`–`bottom` |
| Breaker | `breakers` | `top`–`bottom` |
| OTE | `ote` | `top`–`bottom` |
| Liquidity | `liquidity`: EQH, EQL, PDH, PDL, PWH, PWL, SWING | price ± `LEVEL_BAND_ATR` |
| Asian range | `asia.high`, `asia.low` | price ± `LEVEL_BAND_ATR` |
| Key level | `levels`: DO, NYO, WO, ROUND | price ± `LEVEL_BAND_ATR` |

A zone below price is a **support candidate** (expected reaction: up). A zone above is a **resistance candidate** (expected reaction: down).

### 2.2 Touch
A touch is the first bar whose range enters the zone band from the outside. Later touches of the same zone are separate events with `touchNo` 2, 3, and so on.

### 2.3 Outcome
From the touch bar, look forward at most `HORIZON_BARS`:

| Outcome | Rule |
|---|---|
| `react` | Price moves `REACT_ATR` away from the near edge, in the expected direction, before the zone fails |
| `fail` | A candle closes beyond the far edge by `FAIL_BUFFER_ATR` |
| `timeout` | Neither happened within the horizon. Counted as no reaction |

If one bar satisfies both `react` and `fail`, it counts as `fail`. This matches the conservative fills in the backtester.

Liquidity, Asian-range and key levels get one more label, because a sweep is the normal ICT behaviour there: `sweepReverse` (wick through, close back, then `react`) or `hold` (turned without piercing). Both count as a reaction and are reported separately.

Each event also stores:
- `penetration`: deepest point reached, as a fraction of zone height (above 1 means beyond the far edge)
- `mfeAtr`: largest favourable move within the horizon, in ATR
- `barsToReact`

### 2.4 Features recorded at the touch
All of them are known at the touch bar.

| Feature | Buckets | Source |
|---|---|---|
| `kind` + `dir` | per zone group | engine |
| `htfAligned` | with / against HTF trend | `createHtfTrendTracker` |
| `location` | discount / premium / none | `range.eq` |
| `session` | asia / london / newyork / off | `sessionAt` |
| `touchNo` | first / repeat | replay |
| `obScore` | 0–2 / 3 / 4–5 (order blocks only) | `OrderBlock.score` |
| `adrUsed` | under 50% / 50–80% / 80–100% / over 100% | section 3 |
| `confluence` | 0 / 1 / 2 or more other zones within `CLUSTER_GAP_ATR` | replay |

### 2.5 Constants
In `server/src/reaction/rules.ts`, next to the engine's `RULES` in spirit:

| Name | Start value |
|---|---|
| `REACT_ATR` | 1.0 (a second tier at 2.0 is reported too) |
| `FAIL_BUFFER_ATR` | 0.25 (same as `RULES.stopBufferATR`) |
| `HORIZON_BARS` | 48 |
| `LEVEL_BAND_ATR` | 0.12 (same as `RULES.equalTolATR`) |
| `CLUSTER_GAP_ATR` | 0.25 |
| `MAX_CLUSTER_ATR` | 2 (a merged cluster may not grow taller, so chains of levels do not fuse into one huge band) |
| `REPLAY_STEP` | 4 (`analyze()` runs every 4th bar; touches are still checked on every bar against the zone set known from earlier bars) |
| `MIN_SAMPLE` | 30 |
| `SHRINK_K` | 20 |
| `MAX_ZONE_DISTANCE_ATR` | 10 (same as `RULES.maxSetupDistanceATR`) |

## 3. Daily range (ADR)

`server/src/reaction/adr.ts`, pure functions over D1 candles (or intraday candles grouped by UTC day):

- `adr` = mean of the last 14 completed daily ranges.
- `adrUsed` = today's range so far ÷ `adr`.
- Projected low = today's high − `adr`. Projected high = today's low + `adr`.
- `reachProbability(distance)` = share of past days whose final range was at least today's range so far plus `distance`, among days that had already reached today's range. This is the "Reach" column.

## 4. Turning counts into a probability

Slicing by every feature at once leaves most cells empty. The model is the one `calibration.ts` already uses in spirit: a base rate plus shrunk, additive adjustments.

1. **Base rate** per `kind` + `dir`, shrunk toward the overall rate: `p = (reactions + SHRINK_K × pParent) ÷ (n + SHRINK_K)`.
2. **Feature lift** for each bucket in section 2.4: the shrunk rate inside the bucket, expressed as a difference in log-odds from the base rate.
3. **Score** for a live zone: `logit(p) = logit(base) + Σ lifts`, converted back to a probability.
4. **Cluster**: zones within `CLUSTER_GAP_ATR` merge. The cluster takes the band of the union and the score of its strongest member, with the `confluence` lift applied.
5. **Interval**: Wilson 95% on the base bucket. Shown beside the percentage.

No machine-learning library. The table of lifts is small, readable, and each number can be checked by hand.

## 5. Validation before anything is shown as a percentage

`docs/FEATURE_PLAN.md` notes the engine has no proven edge yet, so these numbers must earn their place.

- Reuse the 70 / 30 split from `walkForward.ts`: fit the model on the first 70% of events by time, score the last 30%.
- Report the **Brier score** of the model against the Brier score of the plain base rate, and a calibration table (predicted 50–60% → realised x%).
- `validated = true` only when the out-of-sample Brier score beats the base rate by at least `MIN_BRIER_GAIN` (0.0005) **and** the paired per-event gain is at least `MIN_GAIN_Z` (2) standard errors, so chance gains on noise do not pass. At least 100 training and 30 test events are needed.
- When `validated` is false, the UI shows the base rate per zone kind, tagged "base rate only", and hides the per-feature adjustment.

## 6. Server changes

New folder `server/src/reaction/`, each file under 400 lines, pure functions, a `*.test.ts` beside each:

| File | Responsibility |
|---|---|
| `rules.ts` | Constants from section 2.5 |
| `zones.ts` | Turn an `Analysis` into followable zone bands; neighbour counting for the confluence feature |
| `touches.ts` | Replay; emit one `ZoneTouch` per touch with its features |
| `outcome.ts` | Label a touch: `react` / `fail` / `timeout`, penetration, MFE |
| `adr.ts` | ADR, usage, projections, reach probability |
| `model.ts` | Shrinkage, lifts, scoring, Wilson interval, clustering |
| `validate.ts` | Time split, Brier score, calibration table |
| `live.ts` | Score the zones of a current `Analysis` into `ReactionBrief` |
| `service.ts` | Build, cache (memory + `reaction_models` table) and refresh the model; concurrent callers share one build |
| `testData.ts` | Seeded candle and touch generators for the tests |

Existing files:

- `types.ts` and its copy `web/lib/types.ts`: add `ZoneTouch`, `ReactionModel`, `ReactionZone`, `AdrState`, `ReactionBrief`, `ReactionReport`.
- `db.ts`: one table, same caching pattern as `backtest_runs`.
  ```sql
  CREATE TABLE IF NOT EXISTS reaction_models (
    symbol TEXT NOT NULL,
    tf TEXT NOT NULL,
    last_candle_time INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    model_json TEXT NOT NULL,
    PRIMARY KEY (symbol, tf)
  );
  ```
- `schemas.ts`: zod schema for the query (`symbol`, `tf`).
- `index.ts`:
  - `GET /api/reaction-zones?symbol=&tf=` → `ReactionBrief` for the live panel.
  - `GET /api/reaction-report?symbol=&tf=` → `ReactionReport` (per-kind table, lifts, validation) for the Backtest tab.
- `routesReaction.ts`: the two routes above, registered from `index.ts`.
- `stream.ts`: `Stream.recompute()` scores zones with the cached model and attaches `reaction: ReactionBrief | null` to the `snapshot` and `analysis` messages. When no model exists the snapshot carries `null`, the build runs in the background, and an `analysis` message follows when it finishes (about 2 s for 3000 M15 bars).

The model is rebuilt when it is missing, from an older `MODEL_VERSION`, or when the newest candle is more than a day past the model's last candle. The build yields to the event loop at every analysis step, so live ticks keep flowing.

## 7. Web changes

Follow `docs/DESIGN.md`. Every string goes in `web/lib/i18n.ts` in EN and BN.

- `web/components/ReactionZones.tsx`, placed in `Brief.tsx` under the trend (bias) block, hidden in replay:
  - A price ladder: resistance zones on top (farthest first), the current price as a gold divider, support zones below (nearest first), at most three each.
  - Row: zone name, distance, a probability bar, `n`, reach. Support rows use Jade (expected move up), resistance rows use Coral, liquidity levels keep a Gold marker.
  - ADR meter in Gold with projected low and high.
  - Rows under `MIN_SAMPLE` are muted (`text-mute`) with "not enough data".
- `Chart.tsx` / `overlay.ts`: a small percentage chip beside each scored zone, outlined Jade (support) or Coral (resistance), on the `bg-hull` surface.
- `ReactionReportPanel.tsx` in `BacktestView.tsx`: a "Study zone reactions" button (on demand, like Run) that shows the per-kind table, the strongest lifts, the out-of-sample verdict and the calibration bins.

## 8. Build order

Status: steps 1–7 are implemented. After each: server typecheck, server tests, web lint.

1. `rules.ts`, `outcome.ts`, `adr.ts` with tests on hand-made candles.
2. `touches.ts` with a no-look-ahead test: truncating the candles after bar *i* must not change any event recorded up to bar *i*.
3. `model.ts` and `validate.ts`; table and cache in `db.ts`.
4. `live.ts`, REST routes, zod schemas.
5. `ReactionZones.tsx` in the Brief, ADR meter, i18n.
6. Chart chips and the Backtest report section.
7. WebSocket attach in `stream.ts`.

## 9. Limits to state in the UI and the Learn tab

- A 64% reaction rate still fails about one time in three. It ranks zones; it does not replace a stop loss.
- Touches of overlapping zones on the same bar are not independent, so the intervals are slightly too narrow.
- Old zones leave the analysis window and stop being followed, which under-counts very old levels.
- High-impact news breaks zones more often. News is not a feature in version 1 because past calendar events are not stored.

## 10. Later, only if version 1 validates

| Idea | Requirement |
|---|---|
| News-window feature | Start storing calendar events from `news.ts` now, so history accumulates |
| DXY / US10Y direction as a feature for gold | The peer feed already used for SMT |
| Retail sentiment as a contrarian feature | An external feed; none is wired today |
| Gradient-boosted model replacing the lift table | Only if it beats the lift table's out-of-sample Brier score by a clear margin |
| AI narration of the panel in EN / BN | Phase 4 "AI setup explanation"; the model receives the computed numbers and never produces its own |

# SMC Desk — Feature Plan

Implement one phase at a time, in order: 0 → 1 → 2 → 3 → 4 → 5.

Why this order: in the backtest the engine has no proven edge yet (win rate about 22%, avgR near 0, grade A does not beat B/C). Phase 1 makes the numbers trustworthy before new concepts are added.

## Context
- `server/`: Express + `ws` + tsx, TypeScript strict. Analysis in `server/src/analysis/` (`engine.ts`, `sessions.ts`, `judas.ts`), plus `backtest.ts`, `journal.ts`, `alerts.ts` (Telegram), `news.ts`, `chartImage.ts`, `providers/mt5.ts`.
- `web/`: Next.js 16 App Router, React 19, Tailwind v4, lightweight-charts. Views in `web/components/`, strings in `web/lib/i18n.ts` (EN + BN).
- `bridge/`: Python MT5 bridge. Broker server time is UTC.

## Phase 0 — Safety net
| Task | Tool |
|---|---|
| `git init`, `.gitignore`, first commit (repo has no git yet) | git |
| Validate every REST body, WS message and bridge payload | `zod` |
| Fix the 13 existing React-compiler lint errors | existing ESLint |

## Phase 1 — Make the numbers trustworthy
| Feature | What to build | Tool |
|---|---|---|
| Storage | Move journal, candle cache and backtest runs out of flat files into SQLite | built-in `node:sqlite` (Node 25, no dependency) |
| Backtest realism | Replay the HTF check, apply spread and commission, allow partial TP and break-even rules | none |
| Backtest report | Profit factor, expectancy, max drawdown, equity curve; breakdown by session, grade, each checklist item, weekday; CSV export | lightweight-charts line series |
| Grade calibration | Report win rate and avgR per checklist item, so weights come from data and not from a fixed count | none |
| Walk-forward split | Tune on the first 70% of candles, report on the last 30% | none |

## Phase 2 — Daily trading tools
| Feature | What to build | Tool |
|---|---|---|
| Position size calculator | Lot size from balance, risk % and SL distance; show it in Brief and `SaveTradeDialog` | bridge: `mt5.symbol_info()` for tick value and contract size |
| Account and positions (read-only) | Balance, equity, open positions drawn on the chart; closed trades auto-saved to the journal | bridge: `mt5.account_info()`, `positions_get()`, `history_deals_get()` |
| Journal analytics | Equity curve, win rate and R by setup, session and day; calendar heatmap; attach chart image | existing `chartImage.ts` |
| Price and zone alerts | User-set price level, or "price entered OB / FVG"; send to Telegram and browser | `web-push` + service worker (`manifest.ts` already exists) |
| Daily risk guard | Max daily loss and max trades per day; warning banner when hit | none |

## Phase 3 — More ICT context
Read `engine.ts` first and skip anything it already does.
- Previous day / week high and low, New York midnight open, weekly open.
- Premium / discount of the dealing range, OTE zone (62–79% retracement).
- Breaker blocks, inducement, equal highs / lows.
- SMT divergence (EURUSD vs GBPUSD, XAUUSD vs DXY). This needs a second symbol feed from the bridge.
- Currency strength meter on the Scanner tab.
- Each new concept gets a `*.test.ts` and a backtest column before it counts toward the grade.

## Phase 4 — Chart and UX
| Feature | Tool |
|---|---|
| Drawing tools (horizontal line, rectangle, fib), saved per symbol | lightweight-charts series primitives |
| Multi-chart watchlist grid | reuse `HtfPane` pattern |
| AI setup explanation in EN / BN (optional) | `@google/genai`, key in server `.env` only |
| Browser check of chart, Brief and split view on desktop and mobile | `@playwright/test` |

## Phase 5 — Only if deployed beyond localhost
- Single-user login token, `helmet`, `express-rate-limit`.
- Process manager: PM2. MT5 needs a Windows host or VPS.
- A broker whose server time is not UTC needs an offset setting in the bridge.

## Rules for the implementer
1. One feature per commit. After each: `npm --prefix server run typecheck`, `npm --prefix server test`, `npm --prefix web run lint`.
2. New logic gets a `*.test.ts` next to it (node:test via tsx).
3. Pure functions, no mutation; files under 400 lines; no `any`.
4. Every UI string goes in `web/lib/i18n.ts` in both EN and BN.
5. Follow `docs/DESIGN.md`: Jade = bullish, Coral = bearish, Gold = liquidity; times via `fmtClock` / `fmtTime` / `fmtDuration`.
6. Next.js 16 differs from older versions: read `web/node_modules/next/dist/docs/` before using a Next API.
7. No order execution from the app. The bridge stays read-only.
8. Secrets only in `.env`; nothing secret in `NEXT_PUBLIC_*`.

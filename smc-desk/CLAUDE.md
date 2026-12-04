# SMC Desk
Smart Money Concepts (SMC) & ICT trading analysis engine and dashboard for Gold/Forex.

## Stack
- Frontend: Next.js 16 (App Router, Turbopack), React 19, Tailwind CSS v4, lightweight-charts
- Backend: Node.js (v25+), Express, WebSocket (`ws`), tsx, TypeScript
- Bridge: Python MT5 bridge (optional live Exness feed)
- Package Manager: npm

## Commands
- dev (all): `npm run server` (port 4000) & `npm run web` (port 3000)
- server dev: `npm --prefix server run dev`
- web dev: `npm --prefix web run dev`
- build: `npm --prefix web run build`
- server typecheck: `npm --prefix server run typecheck`
- server tests (node:test via tsx, `*.test.ts` next to the code): `npm --prefix server test`
- web lint: `npm --prefix web run lint`

## Structure
- `server/` — Node.js analysis engine, backtester, journal storage, REST + WebSocket
  - `server/src/reaction/` — zone-reaction study (spec: `docs/REACTION_ZONES.md`)
- `web/` — Next.js dashboard, TradingView lightweight-charts, multilingual UI (EN/BN)
- `bridge/` — Python MetaTrader 5 bridge script for real candle streaming

## Deploy
- Web on Vercel (root `web`, env `NEXT_PUBLIC_API_URL`); server + bridge stay on the PC behind a tunnel. Guide: `docs/DEPLOY.md`
- `ACCESS_KEY` (server/.env) guards all `/api/*` (except `/api/health`) via `x-access-key` header and `/ws` via `?key=`; `CORS_ORIGINS` limits origins. Web keeps the key in localStorage (`smc.accessKey`, Settings → Server access).

## Conventions
- TypeScript strict everywhere
- Monorepo-style prefix scripts (`npm --prefix server ...`, `npm --prefix web ...`)
- Bengali + English bilingual support in UI via `web/lib/i18n.ts`
- Colors represent trading semantics: Jade = bullish, Coral = bearish, Gold = liquidity

@web/AGENTS.md
@docs/DESIGN.md

<!-- claude-kit:setup v1 -->


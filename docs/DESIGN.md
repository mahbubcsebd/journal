# Design
Source of truth: src/app/globals.css (CSS vars + `@theme inline`). Light + `.dark` class (next-themes).

## Tokens
- Colors (oklch): background, foreground, card, popover, muted(-foreground), border, input, ring, primary, secondary, accent, sidebar.
- Brand: `brand` (green, hue ~162), `brand-ink` (text-safe), `brand-soft` (tint).
- P&L semantics: `profit`/`profit-soft` (teal-green), `loss`/`loss-soft` (coral), `chart-up`/`chart-down`, `warning`/`warning-ink`. Lightness-separated for colour-blind safety. Never use raw red/green.
- Info and categorical: `info`/`info-soft` (blue notes), `chart-1`…`chart-6` (pie/series palette, both themes).
- Fonts: Geist sans, Geist Mono (numbers), Noto Sans Bengali fallback.
- Radius: `--radius` 0.75rem → rounded-sm/md/lg/xl.
- Shadows: `shadow-soft`, `shadow-pop`.
- Utilities: `tabular` (tabular-nums), `bg-grid`.

## Layout
App shell in src/app/(app)/layout.tsx: sidebar (components/layout/sidebar.tsx, nav-config.ts) + topbar + page-header.tsx per page. Command menu (cmdk).
Desktop sidebar has two modes (open / collapsed icon rail, never fully hidden), stored per device in `jr_sidebar` (layout/sidebar-state.ts), default icon rail; one toggle at top right of the logo (logo fades out on the rail), nav scrollbar hidden, width animates and labels fade (icons keep fixed x). Main content is full width (no max-w). Header session + news pills are compact: h-8 rounded-full, 12px, `bg-card/60`; session = live dot + flags + time left (names in tooltip/popover); news = flag + impact dot + title (≤11rem, @6xl+) + countdown + gold sign. News countdown = nearest Medium-or-higher release for the user's currencies (same as the Desk banner); High inside the no-trade window turns solid loss red. The topbar is a `@container`: header items size with `@4xl`/`@6xl`/`@7xl`, not viewport breakpoints.

## Components
src/components/ui (shadcn/ui pattern, Radix + cmdk): button, card, badge, input, dialog, sheet, popover, command, combobox, confirm-dialog, dropdown-menu, skeleton, otp-input, list-editor. Feature components in charts/, dashboard/, calendar/, etc. Motion helpers in components/motion.

## Patterns
- Buttons/badges via cva variants; merge classes with `cn` (clsx + tailwind-merge).
- Money/stat numbers: mono + `tabular`, colored by profit/loss tokens.
- Empty states: components/layout/coming-soon.tsx style; loading: Skeleton.
- Focus ring: global `:focus-visible` outline using `--ring`.
- Dark mode: always define both token sets; test both.

- Form controls share one skin (components/ui/field-styles.ts `fieldVariants`): `Input`, `Textarea`, `Checkbox` (ui/input.tsx) and `Combobox` take `size` sm (h-9, toolbars/filters/inline/desk forms) / default (h-10, forms) / lg (h-11, auth). Never set h-* on them; pick a size. Desk forms use `DeskField` (desk/ui.tsx) label + these controls at sm. Combobox popups auto-get `dark` when the trigger sits inside a `.dark` area. Chat composers and borderless inline title editors are the only exceptions.
- Every select is the shadcn `Combobox` (components/ui/combobox.tsx); in a plain form pass `name` + `defaultValue`. Never use a native `<select>` or `<datalist>` (phones show datalists above the keyboard); for free text with suggestions use `Combobox allowCustom`.
- Pickers open through `ResponsivePopover`: a popover on desktop, a bottom sheet on phones that doesn't focus the search box (no keyboard until tapped).
- Mobile: app shell has a bottom tab bar (components/layout/bottom-nav.tsx); pad for `env(safe-area-inset-*)`; inputs are 16px on phones so iOS doesn't zoom.
- Every popup is the shadcn `Dialog` (side drawers use `Sheet`, which is the same Radix Dialog). Confirmations use `useConfirm()` / `usePrompt()` from confirm-dialog.tsx, never `window.confirm()` / `window.prompt()`.

- Language: write UI text in English and translate with `t()` — `useT()` / `<T>` in client components (cookie `jr_locale`), `getT()` in server components inside Suspense; Bangla strings live in `src/lib/i18n.ts` (missing ones fall back to English). `PageHeader` translates itself.

- Responsive tables: below 640px a wide table becomes cards via `table-cards` (globals.css) + `data-label` on value cells (unlabelled cell = card title, `data-wide` = full row, `--cards-cols`, `--cards-pad`); put any `min-w-*` behind `sm:`. The trades table shows cards below lg and hides columns by container width (`@4xl`–`@6xl`) so laptops never scroll sideways. `DialogContent` is a bottom sheet on phones.

## Don'ts
- No hardcoded hex/hsl colors in components; use tokens.
- No color-only meaning for profit/loss (add sign/icon).
- No generic uniform card grids; vary hierarchy and scale.

## SMC Desk (/desk)
- Trading style picker (first in the toolbar, setting `style`, lib/desk/tradeStyle.ts): Scalping (M5 plan, no breakouts) / Intraday (M15 plan, breakouts, alignment strip) / Swing (H4 plan, no breakouts). SMC setups in every style (intraday too: XAUUSD M15 −7.6R) carry the gold "Not proven yet" chip in brief and entries list; only the London breakout is proven. Picking a style sets the chart TF; "Lock {tf} plan" follows the style's TF.
- Chart toolbar is one row of pickers: Style / Timeframe / Mode / Quality = shadcn `Combobox`, Layers + View (split, lock M15, panel, full screen, replay, screenshot) = `DeskMenu` (components/desk/DeskMenu.tsx: same Popover+Command shell, toggles show a check and keep it open). Popups get `dark` class. Gold "Lock M15 plan" tag shows when locked and chart TF ≠ M15.
- Buy/sell is always `DirBadge` (components/desk/Chips.tsx): rounded-full pill, arrow + BUY/SELL, jade/coral tint + border; used in setup header, entries list (sm), breakout status. Whole sections tint by direction: `DIR_SECTION` (/[0.06] jade/coral bg, no side stripe) on the SMC setup block and a breakout with a trade; entries rows use `DIR_ROW` (full rounded border + tint). No left-border stripes anywhere in the brief: status/note lines are `BOX` + `BOX_TONE` (Chips.tsx: rounded-lg full border /40 + /10 tint, jade/gold/coral/mute). This overrides "2px left border" wording below. Brief panels use px-4 on phones, px-5 from sm. Entries list states (lib/desk/upcomingEntries.ts): enter (jade, pulsing, ring) → watch (gold dot) → next/Later → running (missed trade, "do not chase", 70% opacity, no buy/sell tint) → done. A breakout you can act on (fresh signal or waiting in its window, `isBreakoutLive`/`orderBreakouts`; a missed running trade is not) moves to the top of the brief under the entries list, with a pulsing jade dot in its title. When breakouts are hidden (style ≠ Intraday, or plan TF above H1) the brief shows a mute BOX saying why + a gold one-tap fix button (Switch to Intraday / Switch chart to M15). Small labels (SMC, "Not proven yet") are `Tag` (whitespace-nowrap, mute or gold). Header rows of chips use flex-wrap so items move to the next line whole, never break inside.
- components/desk keep SMC class names (water/hull/deck/line/ink/mute/gold/jade/coral); globals.css `@theme inline` maps them onto Journal tokens (gold→warning, jade→profit, coral→loss).
- Desk shell is always dark (`dark` class on its root): chart canvas colours (lib/desk/format.ts COLORS) are tuned for dark.
- Fits inside app shell: rounded-xl bordered panel, height calc(100dvh-8rem) on lg.
- Section tabs (Chart/Scanner/Backtest/Journal/Learn, lib/desk/tabs.ts) sit in the desk header on every size; on phones they take their own scrollable row right under the title (before price/status) (no bottom bar: the app's bottom nav would cover it). Open tab is in the URL `?tab=learn` (chart = no param), so a section link can be shared. On phones the tabs share the row equally (flex-1, 13px); swipe rows (tabs, `Segmented`) use `no-scrollbar` (globals.css), never a visible bar. Timeframe pickers are always a `Combobox` dropdown (chart toolbar, Backtest), never a 10-button segmented row.
- Candle patterns (lib/desk/candlePatterns.ts) are chart markers under the `patterns` layer: jade/coral when at a zone (`·N` = confluence count), grey when strong but away from any zone.
- D.A.T checklist (DatPanel.tsx, logic in lib/desk/dat.ts) sits under the setup in the brief: D/A/T letter turns jade when its group passes; verdict pill ready=jade, wait=gold, avoid=coral.
- Entry mode (ConfirmEntryPanel.tsx, logic lib/desk/confirmEntry.ts, setting `entryMode`): Limit/Confirm segmented under the setup. Confirm shows a status line with 2px left border (gold waiting, jade confirmed, coral skip) and the live plan; chart hides the Entry line until confirmed and drops all setup lines once skipped.
- Safety in the brief: PositionRiskBanner (role=alert, coral) at the very top when an open trade on this market risks more than balance × riskPct or has no stop; news within ±30 min turns the setup hero into a coral "News: no new trades" block; PreTradeChecklist (4 checks: trend, confirmation, lot, news; Ready jade / Not ready coral pill) sits above Entry mode. Settings balance follows the live MT5 balance while connected.
- Setup, confirm and breakout plans show `PriceTiles` (components/desk/PriceTiles.tsx): 2×2 rounded-xl boxes, Entry = info (blue), Stop = coral, Target = jade, Reward = gold; tinted bg (/10), border (/25 → /55 on hover), thin glow line on top, lift on hover, press scale. Click anywhere on a box copies the plain number (no thousands commas, for MT5; reward copies the R value); caption turns "Copied" + check for 1.2s. Inline prices elsewhere use `CopyPrice`; both share `useCopy`.
- Cursor: globals.css gives every button, link, role=button/tab/option/menuitem, label[for], checkbox/radio/range/file and select `cursor: pointer`; disabled → not-allowed. Menu/command items use `cursor-pointer`.
- Desk scroll panels use `.brief-scroll` (globals.css): 6px rounded thumb, faint at rest, clearer on hover, transparent track; Firefox gets thin + same colours. Brief panel toggles on desktop (setting `briefOpen`, toolbar "Hide/Show panel", key B); on phones it always stacks under the chart.
- Backtest tab has a strategy toggle (SMC setup / D.A.T candles); DatBacktestReport shows a 4-stat strip, a 5-row rule comparison table (3 SMC entry rules + 2 D.A.T rules) and a by-pattern table (R values jade/coral by sign, gold warning under 30 trades).
- Pre-trade checklist adds a spread check (spread above 10% of stop = fail; hidden while spread unknown, lib/desk/useSpread.ts). Confirm entry turning to "enter now" raises toast/notification/sound (useConfirmAlert). Saved trades carry a condition snapshot; Journal tab shows ConditionStats.tsx (met vs not met table, gold counts under 30).
- Backtest: "Killzones only" checkbox (entries only in London/NY 7–10 local) applies to every strategy; D.A.T compare table has a 6th row, London breakout (non-SMC benchmark, M1–H1 only).
- Loss cooldown: settings cooldownLosses (default 2) / cooldownMin (60); server risk guard returns cooldownUntil, RiskGuardBanner shows minutes left, brief shows cooldownBrief notice.
- MTF D.A.T (lib/desk/mtfAlign.ts): AlignStrip.tsx sits above the setup in the brief: 3 cells D·H4 / A·H1 / T·M15 (trend coloured, click = switch chart TF), pill Aligned jade / Mixed gold / Against coral, 2px left border same colour. Pre-trade "trend" item = triple alignment when bias is known.
- Locked plan (setting `lockPlan`, default on, toolbar "Lock M15 plan"): setup, confirm entry, D.A.T panel, alerts and save always use the M15 feed (usePlanFeed.ts); other chart TFs only show the same lines.
- Entries today (UpcomingEntries.tsx, logic lib/desk/upcomingEntries.ts): very top of the brief, one row per strategy (SMC setup, London breakout, New York breakout), sorted now → next (by window) → done. Row = 2px left border + tint: now jade with pulsing dot, next gold, done line at 60% opacity; name, gold "Not proven yet" chip for untested (NY), window times, ▲/▼ icon + text with prices, "x away" for SMC limit. Click scrolls to the section (#desk-setup, #breakout-london, #breakout-ny).
- View menu "SMC setup" (setting `showSmc`, default on): off hides the SMC setup block, its checklist/confirm/D.A.T panels, alignment strip, chart setup lines and confirm alerts; breakouts stay. SMC setup headline carries a small "SMC" chip.
- Session breakouts (BreakoutPanel.tsx per kind london / ny, logic lib/desk/londonBreakout.ts `sessionBreakout`, alert useBreakoutAlert): brief sections above Entry mode on plan TF ≤ H1. NY = London 07–10 range broken in New York 07–10, title carries gold "Not proven yet" chip; chart tags LB / NYB. `CopyTile`s: Asia high jade + Asia low coral side by side, Stop (middle) gold full width (caption = range width), then 2px left-border status (gold forming/waiting/running, jade enter now/target, coral stop, line+mute closed/no break), TradePlan (CopyPrice + lot) and "Save as paper trade" button (SaveTradeDialog, grade null, note "London breakout") while open. Chart: gold dotted "LB buy above/sell below" while waiting, LB entry/stop/target dashed while open. `TradePlan` (ConfirmEntryPanel.tsx) is the shared entry/stop/target + lot block.
- Backtest D.A.T compare adds "fvgLevel" row (video rule: aligned M15 FVG with PDH/PDL/PWH/PWL or session H/L inside, 1:3 target; M15 only) and "smcAligned" row (SMC limit only when H4+H1+M15 agree; M15 runs only).

# Design System — SMC Desk

## Tokens
- **Background**: `var(--color-water)` (`#0f1c24`)
- **Card / Surface**: `var(--color-hull)` (`#15262f`)
- **Elevated / Active**: `var(--color-deck)` (`#1b313b`)
- **Border / Divider**: `var(--color-line)` (`#27434e`)
- **Text Main**: `var(--color-ink)` (`#e7eeea`)
- **Text Secondary**: `var(--color-mute)` (`#8fa5a8`)
- **Accents**:
  - Gold: `var(--color-gold)` (`#e5b84b`) — liquidity & focus
  - Jade: `var(--color-jade)` (`#57bfa4`) — bullish / wins
  - Coral: `var(--color-coral)` (`#e57b63`) — bearish / stops
- **Typography**: `Schibsted Grotesk Variable` + `Hind Siliguri` (Bengali support).

## Layout & Patterns
- **Theme**: Dark mode only (`color-scheme: dark`).
- **Structure**: Header bar with symbol/timeframe selector + tab navigation (Chart, Scanner, Backtest, Journal, Learn, Settings).
- **Chart**: Lightweight-charts canvas with overlay markup for zones, OBs, liquidity lines, and FVGs.
- **Split view**: optional higher-timeframe pane (`HtfPane`) left of the main chart on desktop, above it on mobile; hidden in replay. Each pane carries a top-left chip (`border-line bg-hull/90`, 13px semibold) naming its timeframe.
- **Asian range / Judas swing**: Asia high and low are gold dotted lines (liquidity); a swept side is dimmed. The Judas marker takes the colour of the expected move (Jade / Coral).
- **Side Panel / Brief**: Responsive right column (`brief-scroll`) showing active setup checklist and live bias.
- **Mobile**: Responsive bottom navigation tab bar.
- **Time**: clock times are 12-hour (`fmtClock` / `fmtTime` in `web/lib/format.ts`, e.g. "11 Nov, 2:30 pm"); durations go through `fmtDuration` ("18h 44m"), never raw minutes.
- **Reaction zones**: Brief section is a price ladder (resistance above, gold price divider, support below). Rows use `bg-deck` with a 2px Jade (support) or Coral (resistance) left border, a probability bar in the same colour, and `text-mute` for sample size and reach/depth/run. Under 30 past touches the row is dimmed and shows no percentage. The daily-range meter is Gold. A tag reads "Base rate only" or "Adjusted" depending on out-of-sample validation. On the chart each scored zone gets a small `%` chip (`bg-hull`, Jade/Coral outline).

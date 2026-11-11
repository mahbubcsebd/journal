# SMC Desk

Gold/forex chart e SMC + ICT concept auto-mark kore, setup dekhay, backtest kore,
paper trade track kore. Bangla ar English duitai ache.

```
smc-desk/
  server/   Node.js + TypeScript: analysis engine, backtest, journal, alert, REST + WebSocket
  web/      Next.js dashboard (lightweight-charts)
  bridge/   Python script: Exness MT5 terminal theke candle ane
```

Dorkar: Node.js 20+ (MT5 mode er jonno Python 3.9+ o MetaTrader 5 terminal, Windows).

## 1. Demo mode e chalano (MT5 chara)

```bash
npm run setup
```

Duita terminal e:

```bash
npm run server      # http://localhost:4000
npm run web         # http://localhost:3000
```

Browser e `http://localhost:3000` khulun. Demo mode er price **simulated**, shudhu app ta
kemon kaj kore dekhar jonno.

## 2. Exness er real data (MT5)

1. MetaTrader 5 terminal khule Exness account e (demo hole o cholbe) login korun.
2. Bridge chalu korun:
   ```bash
   cd bridge
   pip install -r requirements.txt
   python mt5_bridge.py
   ```
   `Connected to MT5: account ...` dekhale thik ache.
3. `server/.env.example` copy kore `server/.env` banan, tarpor:
   ```
   DATA_SOURCE=mt5
   ```
4. Server restart korun (`npm run server`).

Symbol er nam e suffix dite hobe na: `XAUUSD` likhle bridge nije `XAUUSDm` / `XAUUSDc`
khuje ney. Onno pair chaile `.env` er `SYMBOLS` e jog korun.

Bridge shudhu price pore; trade open/close korte pare na.

## 3. Ki ki ache

**Chart tab**
- Order block (0-5 score), BOS/CHoCH, FVG, liquidity (equal highs/lows, old high/low,
  previous day o previous week high/low), sweep
- Pro mode e aro: premium/discount, session o kill zone (Asia, London, New York),
  daily/weekly open, round number, OTE, breaker block, swing label
- Setup panel: traffic light (Zone reached / Wait / Stay out), entry, stop, target, R:R,
  checklist, lot size, ek line er market summary
- Zone e tap korle (list e ba chart e) keno oi score peyeche tar bekkha
- Replay: purono candle ek ek kore chaliye practice
- Save image, full screen, candle close countdown, local time
- Keyboard: `1`-`6` timeframe, `F` full screen

**Scanner tab**: sob symbol, M15/H1/H4, sera setup age.

**Backtest tab**: rule gulo purono candle e walk-forward chaliye win rate, total R,
drawdown, profit factor, grade onujayi result, equity curve.

**Journal tab**: setup theke paper trade save (age checklist tick korte hoy), entry o
result M1 candle theke auto hisab hoy (app bondho thakleo), emotion tag, review note,
daily limit warning, emotion onujayi result, CSV download.
Data thake `server/data/journal.json` e.

**Learn tab**: dhap e dhap e ekta trade, score er niyom, glossary.

**Settings**: bhasha, local time, alert (app / browser notification / sound),
account balance o risk %, daily limit.

**Mobile**: niche tab bar. Chrome er menu theke "Add to Home screen" dile app er moto
install hoy.

## 4. Telegram alert (optional)

Browser bondho thakleo notun setup, zone e pouchano ar CHoCH er message pathay.

1. Telegram e `@BotFather` ke `/newbot` diye bot banan, token copy korun.
2. Apnar bot ke ekta message din, tarpor
   `https://api.telegram.org/bot<TOKEN>/getUpdates` khule `chat.id` ta nin.
3. `server/.env` e:
   ```
   TELEGRAM_BOT_TOKEN=...
   TELEGRAM_CHAT_ID=...
   ALERT_WATCH=XAUUSD:M15,XAUUSD:H1
   ```
4. Server restart korun.

## 5. Rule gulo bodlano

Sob threshold `server/src/analysis/engine.ts` er upore `RULES` object e ache
(swing length, displacement size, minimum FVG, equal highs tolerance, minimum score,
stop buffer, minimum R:R, OTE band, session er somoy). Sob ATR e mapa, tai gold ar forex
pair duitai eki rule e chole. Rule bodlanor por Backtest tab e abar chaliye dekhun.

Order block er score (0-5), protita 1 point:

| Check | Mane |
| --- | --- |
| Displacement | Zone theke 1.4 ATR er boro body candle ber hoyeche |
| FVG | Oi move e fair value gap toiri hoyeche |
| Sweep | Zone er age purono high/low sweep kore 3 candle er moddhe reclaim koreche |
| Location | Bullish block discount e, bearish block premium e |
| Fresh | Toiri howar por price ar touch koreni |

Analysis shudhu **closed candle** theke hoy, tai mark gulo repaint kore na.

## 6. Sob somoy chalu rakha (PM2) + baire theke dekha

```bash
npm install -g pm2
npm run build
pm2 start "npm --prefix server start" --name smc-server
pm2 start "npm --prefix web start" --name smc-web
pm2 start bridge/mt5_bridge.py --name smc-bridge --interpreter python
pm2 save
```

Eki Wi-Fi te mobile theke: `http://<PC-er-IP>:3000`.

Baire theke (Cloudflare Tunnel) ba Vercel e frontend rakhle server er public URL ta
`web/.env.local` e din, tarpor abar build korun:

```
NEXT_PUBLIC_API_URL=https://apnar-server-tunnel-url
```

Server e kono login nei. Public URL e dile je keu link jane se journal dekhte o bodlate
parbe, tai tunnel e access control (jemon Cloudflare Access) lagan.

## API

- `GET /api/meta` : data source, symbol list
- `GET /api/analysis?symbol=XAUUSD&tf=M15` : puro analysis (`&until=<candle time>` dile oi somoy porjonto)
- `GET /api/backtest?symbol=XAUUSD&tf=M15`
- `GET /api/scan?tfs=M15,H1,H4`
- `GET/POST /api/journal`, `PATCH/DELETE /api/journal/:id`
- `WS /ws` : `{"type":"subscribe","symbol":"XAUUSD","tf":"M15"}` pathale snapshot + live tick + notun analysis ase

## Mone rakhben

- Egulo fixed rule er mark, prediction na. Profit er guarantee nei.
- Backtest e spread, slippage ar higher-timeframe check dhora nei; real result kichu kharap hobe.
- Session er somoy UTC dhore (Exness server time UTC). Onno broker hole `RULES.sessions` bodlan.
- Lot size USD account dhore hisab; gold ar USD-quoted pair e thik, cross pair e approximate.
- Real taka diye trade korar age demo account e test korun.

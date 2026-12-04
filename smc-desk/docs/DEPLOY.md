# Live deploy: site on Vercel, engine on your PC

Vercel shudhu `web/` (Next.js site) chalate pare. Server (`server/`) Vercel e chalbe na,
karon eta WebSocket rakhe, journal file e lekhe, ar MT5 bridge (`127.0.0.1:8765`) theke
data ne. Tai:

```
Phone / browser ──► Vercel (web)            static site
       │
       └── https + wss ──► Tunnel ──► PC: server :4000 ──► bridge :8765 ──► MT5
```

PC on + MT5 on thakle site live. PC bondho hole site khulbe, kintu data asbe na.

## 1. PC: server + bridge sob somoy chalu

`server/.env` e:

```
DATA_SOURCE=mt5
ACCESS_KEY=<lomba random key>
CORS_ORIGINS=https://<apnar-project>.vercel.app
```

Key banate:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Tarpor PM2 diye chalu rakhun (web PM2 te lagbe na, Vercel e thakbe):

```bash
npm install -g pm2
pm2 start "npm --prefix server start" --name smc-server
pm2 start bridge/mt5_bridge.py --name smc-bridge --interpreter python
pm2 save
```

Windows restart er por auto-start: `npm install -g pm2-windows-startup` → `pm2-startup install`.

## 2. Tunnel: PC er server ke HTTPS URL deya

Vercel site `https`, tai server o `https`/`wss` hote hobe. Router e port khulben na.

**Tailscale Funnel (domain lagbe na, URL bodlay na, free)**

1. https://tailscale.com/download theke install, login.
2. Admin console e MagicDNS + HTTPS certificates on korun, Funnel allow korun (prothom bar command nije link dibe).
3. Chalan:

   ```bash
   tailscale funnel --bg 4000
   ```

4. URL hobe `https://<pc-name>.<tailnet>.ts.net`. Check: browser e `<URL>/api/health` → `{"ok":true,...}`.

**Cloudflare Tunnel (nijer domain Cloudflare e thakle)**: `cloudflared tunnel` diye
`api.apnar-domain.com` → `http://localhost:4000`. `trycloudflare.com` quick tunnel er URL
protibar bodlay, Vercel e bar bar env bodlate hobe — use korben na.

Shudhu port **4000** expose korben. Bridge (8765) kokhono public korben na.

## 3. Vercel e site

1. Code GitHub e push korun (private repo hole o cholbe).
2. vercel.com → Add New Project → repo select.
3. **Root Directory: `web`**. Framework: Next.js (auto).
4. Environment Variable: `NEXT_PUBLIC_API_URL` = tunnel URL (shes e `/` chara).
5. Deploy. URL ta `server/.env` er `CORS_ORIGINS` e boshiye `pm2 restart smc-server`.

`NEXT_PUBLIC_API_URL` bodlale Vercel e Redeploy lagbe (build e bose jay).

## 4. Prothom bar site khule

Settings → **Server access** → `ACCESS_KEY` ta din → *Save and reconnect*.
Key shudhu oi browser e thake; phone e alada kore ekbar dite hobe.

## Nirapotta

- `ACCESS_KEY` chara public URL dile je keu journal bodlate, account balance dekhte, Gemini quota khoroch korte parbe. Key chara tunnel chalu korben na.
- Key kauke diben na, git e commit korben na (`server/.env` gitignore e).
- Key leak hole notun key banan, `.env` e bodlan, `pm2 restart smc-server`, sob browser e notun key din.
- `/api/health` key chara khola (uptime check er jonno); baki sob route ar `/ws` key chay.

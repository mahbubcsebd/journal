# SMC Desk auto-start (24/7)

Cloudflare tunnel Windows service hisebe age thekei chole. Ei folder MT5, bridge ar server auto-start kore.

## File

| File | Kaj |
|------|-----|
| `install.ps1` | Auto-start boshay, ekhoni chalu kore, MT5 startup e dey, sleep bondho kore |
| `status.ps1` | Ki ki cholche dekhay |
| `stop.ps1` | Bridge ar server bondho kore |
| `uninstall.ps1` | Auto-start muche dey |
| `run-bridge.bat` | Bridge chalay, bondho hole 5 sec por abar |
| `run-server.bat` | Server chalay, bondho hole 5 sec por abar |

## Install (ekbar)

1. MT5 khulun, login korun, "Save password" tick din.
2. Start menu > PowerShell > right click > **Run as administrator**.
3. Chalan:
   ```powershell
   powershell -ExecutionPolicy Bypass -File d:\journal\smc-desk\autostart\install.ps1
   ```
4. Duita kalo window khulbe (`SMC Bridge`, `SMC Server`). Minimize korun, close korben na.
5. Check:
   ```powershell
   powershell -ExecutionPolicy Bypass -File d:\journal\smc-desk\autostart\status.ps1
   ```
   Sob `[OK]` hole https://mahbub.me/journal/desk khulun.

## Reboot er por auto-login

Task gula **login korle** chalu hoy. Current gele PC nije login korbe chaile:

1. `Win+R` > `netplwiz`.
2. "Users must enter a user name and password" untick, Apply, password din.
3. Option na dekhale: Settings > Accounts > Sign-in options > "only allow Windows Hello sign-in" off korun.

Sotorkota: auto-login thakle PC er samne je boshbe se dhukte parbe.

BIOS e "Restore on AC power loss = Power On" dile current ashle PC nije on hobe.

## Roj-kar kaj

- **`.env` ba code change korle:** `stop.ps1` chalan, tarpor `Start-ScheduledTask smc-bridge; Start-ScheduledTask smc-server`.
- **Bondho rakhte:** `stop.ps1`. Porer login e abar chalu hobe.
- **Puro muche dite:** `uninstall.ps1` (Administrator).

## Somossa

| `status.ps1` e DOWN | Ki korben |
|---------------------|-----------|
| MT5 terminal | MT5 khulun, login check korun |
| Bridge | `SMC Bridge` window er error porun. `pip install MetaTrader5` |
| SMC server | `SMC Server` window er error porun. `server` folder e `npm install` |
| Tunnel service | Admin PowerShell: `Start-Service cloudflared` |
| smc.mahbub.me | Upore sob OK hole internet ar Cloudflare dashboard e tunnel "Healthy" kina dekhun |

Sob OK kintu desk "Server offline": Vercel e `SMC_API_URL=https://smc.mahbub.me`, `SMC_ACCESS_KEY` ar `SMC_WS_SECRET` `server/.env` er sathe mil ache kina dekhun, tarpor redeploy.

## VPS e nile

1. Windows VPS (2 GB+ RAM). MT5, Python, Node 22/24 LTS install.
2. `smc-desk` folder copy korun (`server/.env` ar `server/data` soho), `node_modules` bad. VPS e `server` folder e `npm install`, ar `pip install MetaTrader5`.
3. PC te `uninstall.ps1` chalan, ar `cloudflared service uninstall`.
4. VPS e cloudflared install kore `cloudflared service install <token>` (token: Cloudflare dashboard > Tunnels > smc-desk).
5. VPS e `install.ps1` chalan. RDP theke ber hote window close (X) korun, **Sign out korben na**.

`smc.mahbub.me` same thake, Vercel e kichu change lagbe na.

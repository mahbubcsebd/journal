"""
MT5 bridge: serves candles from your MetaTrader 5 terminal (Exness) over local HTTP.

    pip install MetaTrader5
    python mt5_bridge.py

Keep the MT5 terminal open and logged in on this PC. The bridge only reads
prices; it cannot place or change trades.

Endpoints
    GET /health
    GET /candles?symbol=XAUUSD&tf=M5&count=3000
    GET /symbol_info?symbol=XAUUSD
    GET /account?days=14
"""

from datetime import datetime, timedelta, timezone
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

try:
    import MetaTrader5 as mt5
except ImportError:
    sys.exit("MetaTrader5 package is missing. Run: pip install MetaTrader5  (Windows only)")

HOST = os.getenv("BRIDGE_HOST", "127.0.0.1")
PORT = int(os.getenv("BRIDGE_PORT", "8765"))
MAX_COUNT = 20000

TIMEFRAMES = {
    "M1": mt5.TIMEFRAME_M1,
    "M3": mt5.TIMEFRAME_M3,
    "M5": mt5.TIMEFRAME_M5,
    "M15": mt5.TIMEFRAME_M15,
    "M30": mt5.TIMEFRAME_M30,
    "H1": mt5.TIMEFRAME_H1,
    "H4": mt5.TIMEFRAME_H4,
    "D1": mt5.TIMEFRAME_D1,
    "W1": mt5.TIMEFRAME_W1,
    "MN1": mt5.TIMEFRAME_MN1,
}

# Exness adds a suffix that depends on the account type (Standard = "m", Cent = "c" ...).
SUFFIXES = ["", "m", "c", "z", "r"]

_lock = threading.Lock()
_resolved = {}


def reconnect():
    """Drop stale IPC state (e.g. after MT5 restarts or PC sleep) and re-initialize."""
    _resolved.clear()
    mt5.shutdown()
    path = os.getenv("MT5_PATH")
    ok = mt5.initialize(path) if path else mt5.initialize()
    if not ok:
        raise RuntimeError(
            f"Could not connect to MetaTrader 5: {mt5.last_error()}\n"
            "Open the MT5 terminal, log in to your Exness account, then try again."
        )
    account = mt5.account_info()
    if account is None:
        raise RuntimeError("MT5 is open but no account is logged in. Log in to Exness inside MT5 first.")
    print(f"Connected to MT5: account {account.login} on {account.server}")
    return account


def ensure_connected():
    account = mt5.account_info()
    if account is None:
        return reconnect()
    return account


def connect():
    try:
        reconnect()
    except RuntimeError as exc:
        sys.exit(str(exc))


SYMBOL_ALIASES = {
    "DXY": ("DXY", "USDX", "DX", "USDOLLAR"),
}


def resolve(symbol):
    """Map a base name like XAUUSD to the name this account uses (e.g. XAUUSDm)."""
    if symbol in _resolved:
        return _resolved[symbol]
    candidates = SYMBOL_ALIASES.get(symbol.upper(), (symbol,))
    info = None
    name = None
    for base in candidates:
        for suffix in SUFFIXES:
            candidate = base + suffix
            info = mt5.symbol_info(candidate)
            if info is not None:
                name = candidate
                break
        if info is not None:
            break
    if info is None:
        for base in candidates:
            matches = mt5.symbols_get(group=f"*{base}*") or []
            if matches:
                info = matches[0]
                name = info.name
                break
    if info is None:
        raise ValueError(f"Symbol {symbol} was not found in this MT5 account")
    mt5.symbol_select(name, True)
    _resolved[symbol] = (name, info.digits)
    return _resolved[symbol]


def candles(symbol, tf, count):
    if tf not in TIMEFRAMES:
        raise ValueError(f"Unknown timeframe {tf}")
    count = max(1, min(int(count), MAX_COUNT))
    ensure_connected()
    name, digits = resolve(symbol)
    rates = mt5.copy_rates_from_pos(name, TIMEFRAMES[tf], 0, count)
    if rates is None:
        err = mt5.last_error()
        # Re-initialize IPC once when MT5 restarted or connection dropped (negative error codes like -10001).
        if err and err[0] < 0:
            reconnect()
            name, digits = resolve(symbol)
            rates = mt5.copy_rates_from_pos(name, TIMEFRAMES[tf], 0, count)
    if rates is None:
        raise RuntimeError(f"MT5 returned no data for {name} {tf}: {mt5.last_error()}")
    return {
        "symbol": name,
        "digits": digits,
        # time is the candle open time in the broker's server time zone
        "candles": [
            [int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), int(r["tick_volume"])]
            for r in rates
        ],
    }


def current_spread(name):
    """Live ask - bid in price units; 0 when there is no tick."""
    tick = mt5.symbol_info_tick(name)
    if tick is None or tick.ask <= 0 or tick.bid <= 0:
        return 0.0
    return max(0.0, float(tick.ask - tick.bid))


def symbol_info(symbol):
    ensure_connected()
    name, digits = resolve(symbol)
    info = mt5.symbol_info(name)
    if info is None:
        err = mt5.last_error()
        if err and err[0] < 0:
            reconnect()
            name, digits = resolve(symbol)
            info = mt5.symbol_info(name)
    if info is None:
        raise RuntimeError(f"MT5 returned no symbol_info for {name}: {mt5.last_error()}")
    return {
        "symbol": name,
        "digits": int(info.digits or digits),
        "tradeTickValue": float(info.trade_tick_value),
        "tradeTickSize": float(info.trade_tick_size),
        "tradeContractSize": float(info.trade_contract_size),
        "volumeMin": float(info.volume_min),
        "volumeMax": float(info.volume_max),
        "volumeStep": float(info.volume_step),
        "currencyProfit": str(info.currency_profit or "USD"),
        "spread": current_spread(name),
    }


def account_snapshot(days=14):
    lookback = max(1, min(int(days), 90))
    info = ensure_connected()
    positions = mt5.positions_get()
    if positions is None:
        err = mt5.last_error()
        if err and err[0] < 0:
            reconnect()
            info = ensure_connected()
            positions = mt5.positions_get()
    if positions is None:
        raise RuntimeError(f"MT5 returned no positions: {mt5.last_error()}")

    now = datetime.now(timezone.utc)
    from_dt = now - timedelta(days=lookback)
    to_dt = now + timedelta(days=1)
    deals = mt5.history_deals_get(from_dt, to_dt)
    if deals is None:
        err = mt5.last_error()
        if err and err[0] < 0:
            reconnect()
            info = ensure_connected()
            deals = mt5.history_deals_get(from_dt, to_dt)
    if deals is None:
        raise RuntimeError(f"MT5 returned no deals: {mt5.last_error()}")

    digits_cache = {}

    def sym_digits(name):
        if name not in digits_cache:
            si = mt5.symbol_info(name)
            digits_cache[name] = int(si.digits) if si and getattr(si, "digits", None) is not None else 2
        return digits_cache[name]

    open_positions = [
        {
            "ticket": int(p.ticket),
            "symbol": str(p.symbol),
            "dir": "bull" if int(p.type) == 0 else "bear",
            "volume": float(p.volume),
            "priceOpen": float(p.price_open),
            "priceCurrent": float(p.price_current),
            "sl": float(p.sl) if float(p.sl) > 0 else None,
            "tp": float(p.tp) if float(p.tp) > 0 else None,
            "profit": float(p.profit),
            "swap": float(getattr(p, "swap", 0.0) or 0.0),
            "time": int(p.time),
            "digits": sym_digits(str(p.symbol)),
            "comment": str(getattr(p, "comment", "") or ""),
        }
        for p in sorted(positions, key=lambda x: int(x.time), reverse=True)
        if int(p.type) in (0, 1)
    ]

    trade_deals = [
        {
            "ticket": int(d.ticket),
            "positionId": int(d.position_id),
            "symbol": str(d.symbol),
            "side": "buy" if int(d.type) == 0 else "sell",
            "entry": int(d.entry),
            "volume": float(d.volume),
            "price": float(d.price),
            "profit": float(d.profit),
            "commission": float(d.commission),
            "swap": float(d.swap),
            "time": int(d.time),
            "digits": sym_digits(str(d.symbol)),
            "comment": str(getattr(d, "comment", "") or ""),
        }
        for d in sorted(deals, key=lambda x: (int(x.time), int(x.ticket)))
        if int(d.type) in (0, 1) and int(d.entry) in (0, 1, 2, 3) and int(d.position_id) > 0
    ]

    return {
        "account": {
            "login": int(info.login),
            "server": str(info.server or ""),
            "currency": str(info.currency or "USD"),
            "leverage": int(getattr(info, "leverage", 0) or 0),
            "balance": float(info.balance),
            "equity": float(info.equity),
            "margin": float(info.margin),
            "marginFree": float(info.margin_free),
            "profit": float(info.profit),
        },
        "positions": open_positions,
        "deals": trade_deals,
    }


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            with _lock:
                if url.path == "/health":
                    try:
                        account = ensure_connected()
                        self._send(200, {"ok": True, "server": getattr(account, "server", None)})
                    except Exception as exc:
                        self._send(200, {"ok": False, "server": None, "error": str(exc)})
                elif url.path == "/candles":
                    self._send(200, candles(query.get("symbol", "XAUUSD"), query.get("tf", "M5"), query.get("count", 500)))
                elif url.path == "/symbol_info":
                    self._send(200, symbol_info(query.get("symbol", "XAUUSD")))
                elif url.path == "/account":
                    self._send(200, account_snapshot(query.get("days", 14)))
                else:
                    self._send(404, {"error": "Not found"})
        except Exception as exc:  # report every failure to the Node server as JSON
            self._send(500, {"error": str(exc)})

    def log_message(self, *_args):
        pass


if __name__ == "__main__":
    connect()
    print(f"MT5 bridge listening on http://{HOST}:{PORT}  (Ctrl+C to stop)")
    try:
        ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        mt5.shutdown()

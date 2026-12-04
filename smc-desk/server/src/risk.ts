import type { PositionSizeResult, SymbolInfo } from './types.js';

function fallbackLossPerLot(symbol: string, entry: number, stop: number): { lossPerLot: number; exact: boolean } {
  const s = symbol.toUpperCase();
  const contract = s.startsWith('XAU') ? 100 : s.startsWith('XAG') ? 5000 : s.startsWith('BTC') || s.startsWith('ETH') ? 1 : 100000;
  const quote = s.slice(3, 6);
  const base = s.slice(0, 3);
  let lossPerLot = Math.abs(entry - stop) * contract;
  let exact = true;
  if (quote !== 'USD') {
    if (base === 'USD') lossPerLot /= entry;
    else exact = false;
  }
  return { lossPerLot, exact };
}

/**
 * Broker-accurate lot size calculator from balance, risk %, and SL distance.
 * Uses MT5 symbol tick value / tick size / volume step when available.
 */
export function calculatePositionSize(
  symbol: string,
  entry: number,
  stop: number,
  balance: number,
  riskPct: number,
  info?: SymbolInfo | null,
): PositionSizeResult {
  const riskMoney = (balance * riskPct) / 100;
  const slDist = Math.abs(entry - stop);
  const hasBrokerSpec = Boolean(info && info.tradeTickSize > 0 && info.tradeTickValue > 0);

  if (!Number.isFinite(entry) || !Number.isFinite(stop) || !Number.isFinite(riskMoney) || slDist <= 0 || riskMoney <= 0) {
    return { lots: 0, loss: 0, exact: hasBrokerSpec, riskMoney: Number.isFinite(riskMoney) ? riskMoney : 0 };
  }

  let lossPerLot: number;
  let exact: boolean;
  if (hasBrokerSpec && info) {
    lossPerLot = (slDist / info.tradeTickSize) * info.tradeTickValue;
    exact = true;
  } else {
    ({ lossPerLot, exact } = fallbackLossPerLot(symbol, entry, stop));
  }

  if (!(lossPerLot > 0)) return { lots: 0, loss: 0, exact, riskMoney };

  const step = info && info.volumeStep > 0 ? info.volumeStep : 0.01;
  const minVol = info && info.volumeMin > 0 ? info.volumeMin : 0.01;
  const maxVol = info && info.volumeMax > 0 ? info.volumeMax : 1000;
  const rawLots = riskMoney / lossPerLot;
  const stepped = Math.floor((rawLots + 1e-12) / step) * step;
  const lots = Math.min(maxVol, Number(stepped.toFixed(6)));

  if (lots < minVol) return { lots: 0, loss: 0, exact, riskMoney };
  return {
    lots,
    loss: Math.round(lots * lossPerLot * 100) / 100,
    exact,
    riskMoney: Math.round(riskMoney * 100) / 100,
  };
}


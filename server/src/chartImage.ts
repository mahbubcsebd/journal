import { deflateSync } from 'node:zlib';
import type { Analysis, Candle } from './types.js';

/**
 * Small dependency-free chart renderer for Telegram alerts: candles, the setup
 * zone and the entry / stop / target lines, encoded as a PNG.
 */

type RGB = readonly [number, number, number];

const WIDTH = 900;
const HEIGHT = 520;
const PAD = { top: 40, right: 108, bottom: 16, left: 12 };
const BARS = 110;
const GRID_LINES = 5;
/** extra room above and below the highest / lowest price, as a share of the range */
const PRICE_MARGIN = 0.06;

// Same palette as the dashboard (docs/DESIGN.md).
const COLOR = {
  water: [15, 28, 36],
  line: [39, 67, 78],
  ink: [231, 238, 234],
  mute: [143, 165, 168],
  jade: [87, 191, 164],
  coral: [229, 123, 99],
} satisfies Record<string, RGB>;

// 5×7 bitmap font, one number per row, most significant bit on the left.
const GLYPH_W = 5;
const GLYPH_H = 7;
const FONT: Record<string, number[]> = {
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x11, 0x1f, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0a],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x11, 0x0a, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '/': [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
};

class Canvas {
  readonly pixels = new Uint8Array(WIDTH * HEIGHT * 3);

  rect(x: number, y: number, w: number, h: number, color: RGB, alpha = 1) {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(WIDTH, Math.round(x + w));
    const y1 = Math.min(HEIGHT, Math.round(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const i = (py * WIDTH + px) * 3;
        for (let k = 0; k < 3; k++) this.pixels[i + k] = Math.round(this.pixels[i + k] * (1 - alpha) + color[k] * alpha);
      }
    }
  }

  /** Horizontal line; `dash` is the length of each drawn and skipped run. */
  hline(x1: number, x2: number, y: number, color: RGB, dash = 0, alpha = 1) {
    for (let x = x1; x < x2; x += dash ? dash * 2 : x2 - x1) {
      this.rect(x, y, dash ? Math.min(dash, x2 - x) : x2 - x1, 1, color, alpha);
    }
  }

  text(x: number, y: number, text: string, color: RGB, scale = 2) {
    let cx = x;
    for (const ch of text.toUpperCase()) {
      const rows = FONT[ch];
      if (rows) {
        for (let r = 0; r < GLYPH_H; r++) {
          for (let b = 0; b < GLYPH_W; b++) {
            if (rows[r] & (1 << (GLYPH_W - 1 - b))) this.rect(cx + b * scale, y + r * scale, scale, scale, color);
          }
        }
      }
      cx += (GLYPH_W + 1) * scale;
    }
  }
}

const textWidth = (text: string, scale = 2) => text.length * (GLYPH_W + 1) * scale;

// ---- PNG encoding ------------------------------------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function encodePng(pixels: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  const stride = WIDTH * 3;
  const raw = Buffer.alloc((stride + 1) * HEIGHT); // each row starts with filter byte 0
  for (let y = 0; y < HEIGHT; y++) raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- Chart -------------------------------------------------------------------
/** PNG of the latest candles with the current setup marked. Candles are oldest first. */
export function renderSetupChart(candles: Candle[], analysis: Analysis, digits: number): Buffer {
  const bars = candles.slice(-BARS);
  if (bars.length < 2) throw new Error('Not enough candles to draw a chart');
  const setup = analysis.setup;

  let hi = Math.max(...bars.map((b) => b.high));
  let lo = Math.min(...bars.map((b) => b.low));
  if (setup) {
    hi = Math.max(hi, setup.entry, setup.stop, setup.target);
    lo = Math.min(lo, setup.entry, setup.stop, setup.target);
  }
  const margin = (hi - lo || 1) * PRICE_MARGIN;
  hi += margin;
  lo -= margin;

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const plotRight = PAD.left + plotW;
  const step = plotW / BARS;
  const bodyW = Math.max(1, Math.floor(step * 0.65));
  const xOf = (i: number) => PAD.left + i * step;
  const yOf = (price: number) => PAD.top + ((hi - price) / (hi - lo)) * plotH;

  const cv = new Canvas();
  cv.rect(0, 0, WIDTH, HEIGHT, COLOR.water);
  for (let g = 0; g <= GRID_LINES; g++) cv.hline(PAD.left, plotRight, PAD.top + (plotH * g) / GRID_LINES, COLOR.line, 0, 0.5);

  if (setup) {
    const zoneColor = setup.dir === 'bull' ? COLOR.jade : COLOR.coral;
    const zoneTime = analysis.orderBlocks.find((o) => o.id === setup.obId)?.time ?? 0;
    const from = Math.max(0, bars.findIndex((b) => b.time >= zoneTime));
    const top = yOf(setup.zoneTop);
    cv.rect(xOf(from), top, plotRight - xOf(from), Math.max(2, yOf(setup.zoneBottom) - top), zoneColor, 0.22);
  }

  bars.forEach((b, i) => {
    const color = b.close >= b.open ? COLOR.jade : COLOR.coral;
    const x = xOf(i);
    cv.rect(x + Math.floor(bodyW / 2), yOf(b.high), 1, Math.max(1, yOf(b.low) - yOf(b.high)), color);
    const top = yOf(Math.max(b.open, b.close));
    cv.rect(x, top, bodyW, Math.max(1, yOf(Math.min(b.open, b.close)) - top), color);
  });

  const priceTag = (price: number, color: RGB, label?: string) => {
    const y = Math.round(yOf(price));
    if (label) {
      cv.hline(PAD.left, plotRight, y, color, 6);
      cv.text(PAD.left + 4, y - GLYPH_H - 4, label, color, 1);
    }
    const text = price.toFixed(digits);
    cv.rect(plotRight + 4, y - 9, textWidth(text) + 8, 19, color);
    cv.text(plotRight + 8, y - 6, text, COLOR.water);
  };

  priceTag(bars[bars.length - 1].close, COLOR.mute);
  if (setup) {
    priceTag(setup.target, COLOR.jade, 'TARGET');
    priceTag(setup.stop, COLOR.coral, 'STOP');
    priceTag(setup.entry, COLOR.ink, 'ENTRY');
  }

  const title = setup
    ? `${analysis.symbol} ${analysis.tf}  ${setup.dir === 'bull' ? 'BUY' : 'SELL'}  GRADE ${setup.grade}  ${setup.rr.toFixed(1)}R`
    : `${analysis.symbol} ${analysis.tf}`;
  cv.text(PAD.left, 13, title, COLOR.ink);

  return encodePng(cv.pixels);
}

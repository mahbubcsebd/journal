import { generateText } from 'ai';
import { googleProvider } from './chat/gemini.js';
import type { Analysis, Bias, ExplainLang, ExplainResponse, ReactionBrief } from './types.js';

export interface ExplainInput {
  analysis: Analysis;
  digits: number;
  lang: ExplainLang;
  bias?: Bias | null;
  reaction?: ReactionBrief | null;
}

export interface ExplainPrompt {
  systemInstruction: string;
  contents: string;
}

export interface ExplainDeps {
  apiKey?: string;
  model?: string;
  now?: () => number;
  generate?: (args: {
    apiKey: string;
    model: string;
    systemInstruction: string;
    contents: string;
  }) => Promise<string>;
}

const DEFAULT_MODEL = 'gemini-3.5-flash';

/** Returns whether a non-empty Gemini API key is configured in env or override. */
export function isExplainConfigured(apiKey = process.env.GEMINI_API_KEY): boolean {
  return Boolean(apiKey && apiKey.trim().length > 0);
}

/** Resolves the configured Gemini model name with a sensible default. */
export function resolveExplainModel(model = process.env.GEMINI_MODEL): string {
  const trimmed = model?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_MODEL;
}

function fmtNum(v: number, digits: number): string {
  return v.toFixed(digits);
}

/** Extracts a clean readable message when the Gemini SDK embeds raw JSON error payloads. */
export function formatExplainError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const start = raw.indexOf('{');
  if (start >= 0) {
    try {
      const parsed = JSON.parse(raw.slice(start)) as { error?: { message?: string } };
      const msg = parsed?.error?.message?.trim();
      if (msg) return msg.split('\n')[0];
    } catch {
      // Keep raw message when it is not JSON.
    }
  }
  return raw;
}

function summarizeZone(label: string, z: { side: string; top: number; bottom: number; probability: number | null; n: number } | undefined, digits: number) {
  if (!z) return null;
  const prob = z.probability !== null ? `${Math.round(z.probability * 100)}% (n=${z.n})` : 'low sample';
  return `${label}: ${z.side} ${fmtNum(z.bottom, digits)}-${fmtNum(z.top, digits)}, reaction=${prob}`;
}

/** Builds a strictly grounded prompt from computed SMC analysis and optional context. */
export function buildExplainPrompt({ analysis, digits, lang, bias, reaction }: ExplainInput): ExplainPrompt {
  const languageRule =
    lang === 'bn'
      ? 'Write the explanation in clear, natural Bangla (বাংলা script). You may keep standard terms like Order Block, FVG, BOS, CHoCH, SL, TP, R:R in English where clearer.'
      : 'Write the explanation in concise, direct English.';

  const systemInstruction = [
    'You are an objective Smart Money Concepts (SMC) desk analyst.',
    languageRule,
    'Use ONLY the numbers, levels, and status checks provided in the snapshot.',
    'Never invent prices, percentages, or profit guarantees.',
    'Respond with 3-4 crisp bullet points covering: (1) HTF bias and premium/discount location, (2) setup entry/stop/target or why no trade setup is active, and (3) what confirmation or invalidation level matters next.',
    'Keep the whole answer under 150 words.',
  ].join(' ');

  const p = (v: number) => fmtNum(v, digits);
  const lines: string[] = [
    `Market: ${analysis.symbol} (${analysis.tf})`,
    `Current close: ${p(analysis.lastClose)} | ATR: ${p(analysis.atr)}`,
    `Structure trend: ${analysis.trend} | HTF (${analysis.htf ?? 'none'}): ${analysis.htfTrend ?? 'n/a'}`,
  ];

  if (bias) {
    lines.push(`Bias map: M15=${bias.M15}, H1=${bias.H1}, H4=${bias.H4}, D1=${bias.D1}`);
  }

  if (analysis.range) {
    const zone = analysis.lastClose > analysis.range.eq ? 'premium' : 'discount';
    lines.push(
      `Dealing range: ${p(analysis.range.low)}-${p(analysis.range.high)}, eq=${p(analysis.range.eq)} (price in ${zone})`,
    );
  }

  if (analysis.setup) {
    const s = analysis.setup;
    const passed = s.checks.filter((c) => c.ok).map((c) => c.key);
    const failed = s.checks.filter((c) => !c.ok).map((c) => c.key);
    lines.push(
      `Active setup: ${s.dir === 'bull' ? 'BUY' : 'SELL'} grade=${s.grade}, tapped=${s.tapped}, RR=${s.rr.toFixed(1)}`,
      `Entry=${p(s.entry)}, Stop=${p(s.stop)}, Target=${p(s.target)} (${s.targetKind}), Zone=${p(s.zoneBottom)}-${p(s.zoneTop)}`,
      `Checks passed (${passed.length}/${s.checks.length}): ${passed.join(', ') || 'none'}`,
      `Checks failed: ${failed.join(', ') || 'none'}`,
    );
  } else {
    lines.push(`Active setup: none (reason=${analysis.setupNote || 'no_zone'})`);
  }

  const nearbyObs = analysis.orderBlocks
    .filter((ob) => !ob.mitigated)
    .slice(0, 2)
    .map((ob) => `${ob.dir} OB ${p(ob.bottom)}-${p(ob.top)} (score=${ob.score}/5)`);
  if (nearbyObs.length > 0) lines.push(`Nearest Order Blocks: ${nearbyObs.join('; ')}`);

  if (analysis.judas) lines.push(`Judas swing: ${analysis.judas.dir} at ${p(analysis.judas.level)}`);
  if (analysis.smt) lines.push(`SMT divergence: ${analysis.smt.dir} vs ${analysis.smt.peer}`);

  const rAbove = summarizeZone('Nearest resistance', reaction?.above[0], digits);
  const rBelow = summarizeZone('Nearest support', reaction?.below[0], digits);
  if (rAbove) lines.push(rAbove);
  if (rBelow) lines.push(rBelow);

  return { systemInstruction, contents: lines.join('\n') };
}

async function generateViaSdk({
  apiKey,
  model,
  systemInstruction,
  contents,
}: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  contents: string;
}): Promise<string> {
  const google = googleProvider(apiKey);
  const { text } = await generateText({
    model: google(model),
    system: systemInstruction,
    prompt: contents,
    temperature: 0.2,
    maxOutputTokens: 450,
    maxRetries: 0, // fail fast; the Brief surfaces a clean message via formatExplainError.
  });
  return text.trim();
}

/** Explains the current market setup in English or Bangla using Gemini, or reports unconfigured. */
export async function explainSetupWithGemini(input: ExplainInput, deps: ExplainDeps = {}): Promise<ExplainResponse> {
  const apiKey = (deps.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const now = deps.now ?? Date.now;
  if (!isExplainConfigured(apiKey)) {
    return {
      configured: false,
      lang: input.lang,
      model: null,
      text: null,
      generatedAt: now(),
    };
  }

  const model = resolveExplainModel(deps.model);
  const { systemInstruction, contents } = buildExplainPrompt(input);
  const run = deps.generate ?? generateViaSdk;
  const text = (await run({ apiKey, model, systemInstruction, contents })).trim();
  if (!text) {
    throw new Error('Gemini returned an empty setup explanation');
  }

  return {
    configured: true,
    lang: input.lang,
    model,
    text,
    generatedAt: now(),
  };
}


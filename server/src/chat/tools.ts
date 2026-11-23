import { z } from 'zod';
import type { Analysis, TF } from '../types.js';
import { TIMEFRAMES } from '../types.js';
import type { GeminiToolDef } from './gemini.js';
import { summarizeAnalysis, toToolText } from './summarize.js';

/** Reads one of our own REST endpoints and returns parsed JSON. Injected so tests need no server. */
export type GetJson = (path: string) => Promise<unknown>;

export interface ToolEnv {
  getJson: GetJson;
  symbols: readonly string[];
  defaultSymbol: string;
  defaultTf: TF;
}

const RECENT_TRADES = 10;

const TF_ENUM = [...TIMEFRAMES] as string[];

function marketSchema(env: ToolEnv) {
  return z.object({
    symbol: z.string().refine((s) => env.symbols.includes(s), 'unknown symbol').optional(),
    tf: z.enum(TIMEFRAMES as [TF, ...TF[]]).optional(),
  });
}

const symbolProp = { type: 'string', description: 'Symbol, e.g. XAUUSD. Omit for the one the user is viewing.' };
const tfProp = { type: 'string', enum: TF_ENUM, description: 'Timeframe. Omit for the one the user is viewing.' };

function tool(name: string, description: string, properties: Record<string, unknown>): GeminiToolDef {
  // Gemini rejects an empty properties object, so parameterless tools omit `parameters`.
  return Object.keys(properties).length === 0
    ? { name, description }
    : { name, description, parameters: { type: 'object', properties } };
}

export const TOOL_DEFS: GeminiToolDef[] = [
  tool(
    'get_market_analysis',
    'Live SMC analysis for a symbol/timeframe: trend, HTF bias, nearest live order blocks, FVGs, liquidity, recent BOS/CHoCH, dealing range, key levels, Asia range, Judas swing, SMT, and the active trade setup with its checklist and grade.',
    { symbol: symbolProp, tf: tfProp },
  ),
  tool(
    'get_reaction_zones',
    'Zones above and below price ranked with historical reaction odds (bounce/break probability, sample size, reach), plus the daily-range meter and whether the model is validated.',
    { symbol: symbolProp, tf: tfProp },
  ),
  tool(
    'get_news',
    'Economic calendar for the symbol currencies this week: upcoming high/medium impact events, the next event and any active news alert window.',
    { symbol: symbolProp },
  ),
  tool('get_currency_strength', 'Relative strength of the major currencies (USD, EUR, GBP, JPY, ...) across the forex pairs.', {
    tf: tfProp,
  }),
  tool(
    'get_journal_stats',
    "The user's trade journal analytics (win rate, expectancy, R by setup/session/day) and their most recent trades.",
    {},
  ),
  tool('get_risk_guard', "Today's trade count and realized R versus the user's daily limits.", {}),
];

export interface ToolResult {
  content: string;
  isError: boolean;
}

const ok = (value: unknown): ToolResult => ({ content: toToolText(value), isError: false });
const err = (message: string): ToolResult => ({ content: message, isError: true });

function qs(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

/** Runs one tool call. Never throws: failures become an error result the model can explain. */
export async function runTool(env: ToolEnv, name: string, rawInput: unknown): Promise<ToolResult> {
  const input = marketSchema(env).safeParse(rawInput ?? {});
  if (!input.success) return err(`Invalid tool input: ${input.error.issues.map((i) => i.message).join('; ')}`);
  const symbol = input.data.symbol ?? env.defaultSymbol;
  const tf = input.data.tf ?? env.defaultTf;

  try {
    switch (name) {
      case 'get_market_analysis': {
        const res = (await env.getJson(`/api/analysis?${qs({ symbol, tf })}`)) as { analysis: Analysis };
        return ok(summarizeAnalysis(res.analysis));
      }
      case 'get_reaction_zones':
        return ok(await env.getJson(`/api/reaction-zones?${qs({ symbol, tf })}`));
      case 'get_news':
        return ok(await env.getJson(`/api/news?${qs({ symbol })}`));
      case 'get_currency_strength':
        return ok(await env.getJson(`/api/strength?${qs({ tf })}`));
      case 'get_journal_stats': {
        const res = (await env.getJson('/api/journal')) as { trades: unknown[]; analytics: unknown };
        return ok({ analytics: res.analytics, recentTrades: res.trades.slice(0, RECENT_TRADES) });
      }
      case 'get_risk_guard':
        return ok(await env.getJson('/api/risk-guard'));
      default:
        return err(`Unknown tool: ${name}`);
    }
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}

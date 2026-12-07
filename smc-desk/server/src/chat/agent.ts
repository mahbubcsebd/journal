import { APICallError, jsonSchema, type LanguageModel, type ModelMessage, RetryError, stepCountIs, streamText, tool, type ToolSet } from 'ai';
import { CHAT_FALLBACK_MODEL, CHAT_MAX_TOKENS, CHAT_MODEL, MAX_TOOL_ROUNDS } from './config.js';
import { GeminiApiError, getGeminiKey, googleProvider } from './gemini.js';
import { type ChatContext, contextBlock, SYSTEM_PROMPT } from './prompt.js';
import { runTool, TOOL_DEFS, type ToolEnv } from './tools.js';

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentInput {
  history: readonly ChatTurn[];
  context: ChatContext;
  env: ToolEnv;
  emit: (event: ChatEvent) => void;
  signal?: AbortSignal;
  /** Tests inject a mock model; omitted in production. */
  model?: LanguageModel;
}

/** The AI SDK wraps an exhausted retry in RetryError; classify by the underlying cause. */
const unwrap = (e: unknown): unknown => (RetryError.isInstance(e) ? (e.lastError ?? e) : e);

/** Friendly message for the failures a user can act on; details stay in the server log. */
export function describeApiError(e: unknown): string {
  const err = unwrap(e);
  const status = APICallError.isInstance(err) ? (err.statusCode ?? 0) : err instanceof GeminiApiError ? err.status : 0;
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID/i.test(String((err as Error)?.message))) {
    return 'AI key invalid or missing (server GEMINI_API_KEY).';
  }
  if (status === 429) return 'AI free quota hit. Wait a minute and try again.';
  if (status) return `AI service error (${status}). Try again.`;
  return 'Chat failed. Try again.';
}

const RETRYABLE_STATUS = new Set([429, 500, 503]);
const isRetryable = (e: unknown) => {
  const err = unwrap(e);
  return APICallError.isInstance(err) && (err.isRetryable || RETRYABLE_STATUS.has(err.statusCode ?? 0));
};

/** Our tool declarations → AI SDK tools whose execute runs the existing runTool against the user's own data. */
function toAiTools(env: ToolEnv): ToolSet {
  const tools: ToolSet = {};
  for (const d of TOOL_DEFS) {
    const schema = (d.parameters ?? { type: 'object', properties: {} }) as Record<string, unknown>;
    tools[d.name] = tool({
      description: d.description,
      inputSchema: jsonSchema(schema),
      execute: async (args) => {
        const r = await runTool(env, d.name, (args ?? {}) as Record<string, unknown>);
        return r.isError ? { error: r.content } : { result: r.content };
      },
    });
  }
  return tools;
}

/**
 * Streams an answer on the Vercel AI SDK: the model may call tools (run on our
 * server against the user's own data) across several steps before writing its
 * answer. Text streams as it is written and each tool as it is called. On a
 * rate-limit/overload error before any output, falls back to the next model
 * (free-tier quotas are per model).
 */
export async function runAgent({ history, context, env, emit, signal, model }: AgentInput): Promise<void> {
  const apiKey = getGeminiKey();
  if (!apiKey && !model) throw new GeminiApiError(401, 'GEMINI_API_KEY missing');

  const system = `${SYSTEM_PROMPT}\n\n${contextBlock(context)}`;
  const messages: ModelMessage[] = history.map((t) => ({ role: t.role, content: t.content }));
  const tools = toAiTools(env);
  const modelIds = model ? [null] : [...new Set([CHAT_MODEL, CHAT_FALLBACK_MODEL])];
  const provider = model ? null : googleProvider(apiKey!);

  let lastErr: unknown;
  for (let i = 0; i < modelIds.length; i++) {
    const last = i === modelIds.length - 1;
    const modelId = modelIds[i];
    const chosen = model ?? provider!(modelId!);
    let streamed = '';
    let emitted = false;
    let finishReason: string | undefined;
    try {
      const result = streamText({
        model: chosen,
        system,
        messages,
        tools,
        stopWhen: stepCountIs(MAX_TOOL_ROUNDS + 1),
        temperature: 0.5,
        maxOutputTokens: CHAT_MAX_TOKENS,
        // We own the retry: fail fast on an overloaded model so we fall back to the next one.
        maxRetries: 0,
        abortSignal: signal,
      });
      for await (const part of result.fullStream) {
        if (part.type === 'text-delta') {
          emitted = true;
          streamed += part.text;
          emit({ type: 'text', text: part.text });
        } else if (part.type === 'start-step' && streamed && !streamed.endsWith('\n\n')) {
          // A fresh step after text (e.g. a tool round) reads better with a blank line.
          streamed += '\n\n';
          emit({ type: 'text', text: '\n\n' });
        } else if (part.type === 'tool-call') {
          emitted = true;
          emit({ type: 'tool', name: part.toolName });
        } else if (part.type === 'finish') {
          finishReason = part.finishReason;
        } else if (part.type === 'error') {
          throw part.error;
        }
      }
      if (finishReason === 'content-filter') {
        emit({ type: 'error', message: 'The assistant declined this request.' });
        return;
      }
      if (finishReason === 'length') emit({ type: 'text', text: '\n\n…(answer cut short, ask me to continue)' });
      emit({ type: 'done' });
      return;
    } catch (e) {
      lastErr = e;
      if (!emitted && !last && !signal?.aborted && isRetryable(e)) {
        console.warn(`[chat] ${modelId} → ${(e as Error)?.message ?? e}; trying the next model`);
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

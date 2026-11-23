import { CHAT_FALLBACK_MODEL, CHAT_MAX_TOKENS, CHAT_MODEL, MAX_TOOL_ROUNDS, QUOTA_RETRY_DELAY_MS } from './config.js';
import {
  type GeminiContent,
  GeminiApiError,
  type GeminiPart,
  getGeminiKey,
  streamGemini,
} from './gemini.js';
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
}

const BLOCKED_REASONS = new Set(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);

/** Friendly message for the failures a user can act on; details stay in the server log. */
export function describeApiError(e: unknown): string {
  if (!(e instanceof GeminiApiError)) return 'Chat failed. Try again.';
  if (e.status === 401 || e.status === 403 || /API key not valid|API_KEY_INVALID/i.test(e.message)) {
    return 'AI key invalid or missing (server GEMINI_API_KEY).';
  }
  if (e.status === 429) return 'AI free quota hit. Wait a minute and try again.';
  return `AI service error (${e.status}). Try again.`;
}

const RETRYABLE_STATUS = new Set([429, 500, 503]);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

/**
 * Runs one model call; on a rate-limit/overload error before any output arrived, retries once on the
 * same model after a short wait, then once on the fallback model. Free-tier quotas are per model.
 */
export async function withQuotaFallback(
  run: (model: string) => Promise<void>,
  hasOutput: () => boolean,
  signal?: AbortSignal,
): Promise<void> {
  const models = [CHAT_MODEL, CHAT_MODEL, CHAT_FALLBACK_MODEL];
  let lastError: unknown;
  for (let i = 0; i < models.length; i++) {
    try {
      await run(models[i]);
      return;
    } catch (e) {
      lastError = e;
      const retryable = e instanceof GeminiApiError && RETRYABLE_STATUS.has(e.status);
      if (!retryable || hasOutput() || signal?.aborted || i === models.length - 1) throw e;
      if (i === 0) await sleep(QUOTA_RETRY_DELAY_MS, signal);
    }
  }
  throw lastError;
}

/** Streams an answer, running tool calls until the model has what it needs (bounded by MAX_TOOL_ROUNDS). */
export async function runAgent({ history, context, env, emit, signal }: AgentInput): Promise<void> {
  const apiKey = getGeminiKey();
  if (!apiKey) throw new GeminiApiError(401, 'GEMINI_API_KEY missing');
  let contents: GeminiContent[] = history.map((t) => ({
    role: t.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: t.content }],
  }));
  const systemInstruction = `${SYSTEM_PROMPT}\n\n${contextBlock(context)}`;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const modelParts: GeminiPart[] = [];
    let finishReason: string | undefined;
    let blockReason: string | undefined;

    const consume = async (model: string): Promise<void> => {
      const stream = streamGemini(
        { model, systemInstruction, contents, tools: TOOL_DEFS, maxOutputTokens: CHAT_MAX_TOKENS },
        apiKey,
        signal,
      );
      for await (const chunk of stream) {
        blockReason = chunk.promptFeedback?.blockReason ?? blockReason;
        const candidate = chunk.candidates?.[0];
        finishReason = candidate?.finishReason ?? finishReason;
        for (const part of candidate?.content?.parts ?? []) {
          modelParts.push(part);
          if (part.text && !part.thought) emit({ type: 'text', text: part.text });
        }
      }
    };
    await withQuotaFallback(consume, () => modelParts.length > 0, signal);

    if (blockReason || (finishReason && BLOCKED_REASONS.has(finishReason))) {
      emit({ type: 'error', message: 'The assistant declined this request.' });
      return;
    }

    const calls = modelParts.flatMap((p) => (p.functionCall ? [p.functionCall] : []));
    if (calls.length === 0) {
      if (finishReason === 'MAX_TOKENS') emit({ type: 'text', text: '\n\n…(answer cut short, ask me to continue)' });
      emit({ type: 'done' });
      return;
    }

    for (const call of calls) emit({ type: 'tool', name: call.name });
    const responses = await Promise.all(
      calls.map(async (call): Promise<GeminiPart> => {
        const r = await runTool(env, call.name, call.args);
        return { functionResponse: { name: call.name, response: r.isError ? { error: r.content } : { result: r.content } } };
      }),
    );
    // Keep the model's raw parts (Gemini needs thought signatures echoed back) and send all results in ONE user turn.
    contents = [...contents, { role: 'model', parts: modelParts }, { role: 'user', parts: responses }];
  }

  emit({ type: 'error', message: 'Too many tool steps. Ask a narrower question.' });
}

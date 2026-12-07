import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError, jsonSchema, type LanguageModel, type ModelMessage, RetryError, stepCountIs, streamText, tool, type ToolSet } from "ai";
import type { z } from "zod";

/**
 * Gemini client. Structured-output / JSON calls use a minimal REST client (the
 * key is sent in the `x-goog-api-key` header; `GEMINI_BASE_URL` points tests at
 * a local mock). The streaming chat (`chatWithTools`) uses the Vercel AI SDK
 * (`@ai-sdk/google`) over the same `GEMINI_API_KEY`.
 */
export class AiError extends Error {
  constructor(
    message: string,
    public code: "NOT_CONFIGURED" | "RATE_LIMITED" | "BAD_KEY" | "BAD_RESPONSE" | "UNAVAILABLE",
  ) {
    super(message);
  }
}

// "gemini-flash-latest" always points at Google's current Flash model, so the
// app keeps working when a pinned version is retired. GEMINI_MODEL overrides it.
const DEFAULT_MODEL = "gemini-flash-latest";
// Busy, retired or slow models fall through to the next; the lite model is
// the fast, high-capacity last resort.
const FALLBACK_MODELS = ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-3.5-flash-lite"];
/** Per-model wait: a few attempts must fit in a 60-second function. */
const ATTEMPT_TIMEOUT_MS = 18_000;
/** Statuses where another model may succeed: retired, quota/rate, overloaded. */
const TRY_NEXT = new Set([404, 429, 500, 502, 503, 504]);

/** Models that were busy or silent recently are skipped for a few minutes (per server instance). */
const COOLDOWN_MS = 5 * 60_000;
const coolingUntil = new Map<string, number>();
const cooling = (model: string) => (coolingUntil.get(model) ?? 0) > Date.now();
const coolDown = (model: string) => coolingUntil.set(model, Date.now() + COOLDOWN_MS);
/** Tests only: forget which models were cooling down. */
export const resetModelCooldowns = () => coolingUntil.clear();

export const aiModel = () => process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
export const aiConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

/** Google's own error text, e.g. "API key expired. Please renew the API key." */
async function googleMessage(res: Response) {
  const body = await res.text().catch(() => "");
  try {
    const m = (JSON.parse(body) as { error?: { message?: string } }).error?.message;
    if (m) return m.slice(0, 300);
  } catch {}
  return body.slice(0, 300);
}

type Endpoint = { name: "gemini-api" | "vertex-ai"; url: (model: string, stream?: boolean) => string };

/**
 * Google serves Gemini from two APIs. AI Studio keys ("AIza…") work on the
 * Gemini API; Vertex AI express-mode keys (often "AQ.…") work on Vertex AI.
 * Try the Gemini API first and fall back to Vertex AI if the key is refused.
 */
function endpoints(): Endpoint[] {
  const custom = process.env.GEMINI_BASE_URL?.replace(/\/$/, "");
  const method = (stream?: boolean) => (stream ? "streamGenerateContent?alt=sse" : "generateContent");
  if (custom) return [{ name: "gemini-api", url: (m, st) => `${custom}/v1beta/models/${encodeURIComponent(m)}:${method(st)}` }];
  return [
    {
      name: "gemini-api",
      url: (m, st) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:${method(st)}`,
    },
    {
      name: "vertex-ai",
      url: (m, st) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:${method(st)}`,
    },
  ];
}

export type AiMeta = { endpoint: Endpoint["name"]; model: string };

export async function generateJson<T>(opts: {
  system: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
  validate: z.ZodType<T>;
  temperature?: number;
}): Promise<T> {
  return (await generateJsonWithMeta(opts)).data;
}

export type GeminiPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  inlineData?: { mimeType: string; data: string };
};
export type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };
type GeminiReply = {
  candidates?: { content?: { role?: string; parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

/**
 * One generateContent call with the shared resilience: configured model,
 * then fallbacks on busy/retired/slow models, Gemini API then Vertex AI.
 */
export async function callGemini(body: Record<string, unknown>, budgetMs = 50_000): Promise<{ reply: GeminiReply } & AiMeta> {
  const { res, ...used } = await openGemini(body, budgetMs, false);
  const reply = (await res.json()) as GeminiReply;
  if (reply.promptFeedback?.blockReason) throw new AiError("Gemini declined to answer this request.", "BAD_RESPONSE");
  return { reply, ...used };
}

/** Wait this long for a streamed answer to start; the stream itself may take longer. */
const STREAM_START_MS = 18_000;

async function openGemini(body: Record<string, unknown>, budgetMs: number, stream: boolean): Promise<{ res: Response } & AiMeta> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new AiError("AI isn't set up yet. Add GEMINI_API_KEY to the server environment.", "NOT_CONFIGURED");
  const payload = JSON.stringify(body);
  const models = [...new Set([aiModel(), ...FALLBACK_MODELS])];
  const apis = endpoints();
  let res: Response | null = null;
  let used: AiMeta | null = null;
  let timedOut = 0;
  const started = Date.now();
  apis: for (const [ai, api] of apis.entries()) {
    for (const [mi, model] of models.entries()) {
      const last = mi === models.length - 1;
      if (cooling(model) && !last) continue;
      // Stay inside the function's time limit.
      if (Date.now() - started > budgetMs) break apis;
      try {
        // Time out waiting for the answer to start, never in the middle of reading it.
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), last ? 25_000 : stream ? STREAM_START_MS : ATTEMPT_TIMEOUT_MS);
        try {
          res = await fetch(api.url(model, stream), {
            method: "POST",
            headers: { "content-type": "application/json", "x-goog-api-key": key },
            body: payload,
            signal: ctl.signal,
          });
        } finally {
          if (stream) clearTimeout(t);
        }
        if (!stream) {
          // A slow body still counts against this model's time.
          const text = await res.text().finally(() => clearTimeout(t));
          res = new Response(text, { status: res.status, headers: res.headers });
        }
      } catch (e) {
        timedOut++;
        coolDown(model);
        console.warn(`[ai] ${api.name}: ${model} gave no answer in time`, e instanceof Error ? e.name : e);
        res = null;
        continue;
      }
      used = { endpoint: api.name, model };
      if (TRY_NEXT.has(res.status) && res.status !== 404) coolDown(model);
      if (TRY_NEXT.has(res.status) && !last) {
        console.warn(`[ai] ${api.name}: ${model} → ${res.status} ${await googleMessage(res)}; trying the next model`);
        continue;
      }
      // Key refused by this API: it may belong to the other one.
      if ((res.status === 401 || res.status === 403) && ai < apis.length - 1) {
        console.warn(`[ai] ${api.name} refused the key (${res.status}): ${await googleMessage(res)}; trying ${apis[ai + 1].name}`);
        continue apis;
      }
      break apis;
    }
  }
  if (!res || !used)
    throw new AiError(
      timedOut ? "Gemini is very busy right now and didn't answer in time. Please try again in a minute." : "Couldn't reach Gemini. Please try again.",
      "UNAVAILABLE",
    );

  if (!res.ok) {
    const msg = await googleMessage(res);
    console.error(`[ai] ${used.endpoint} ${used.model} ${res.status}: ${msg}`);
    if (res.status === 429) throw new AiError(`Gemini's free-tier limit was reached. Wait a minute and try again. (${msg})`, "RATE_LIMITED");
    if (/api[ _-]?key|API_KEY|permission|unauthori[sz]ed|credential/i.test(msg) || res.status === 401 || res.status === 403)
      throw new AiError(`Google rejected the Gemini API key: ${msg}`, "BAD_KEY");
    if (res.status === 404) throw new AiError(`No Gemini model was found for this key (tried ${models.join(", ")}): ${msg}`, "UNAVAILABLE");
    if (res.status === 400) throw new AiError(`Gemini rejected the request: ${msg}`, "BAD_RESPONSE");
    throw new AiError(`Gemini is unavailable right now (${res.status}): ${msg}`, "UNAVAILABLE");
  }
  return { res, ...used };
}

export async function generateJsonWithMeta<T>(opts: {
  system: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
  validate: z.ZodType<T>;
  temperature?: number;
}): Promise<{ data: T } & AiMeta> {
  const { reply: json, ...used } = await callGemini({
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
    generationConfig: {
      temperature: opts.temperature ?? 0.4,
      responseMimeType: "application/json",
      responseSchema: opts.responseSchema,
    },
  });
  const text =
    json.candidates?.[0]?.content?.parts
      ?.filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("") ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    console.error("[ai] unreadable answer", json.candidates?.[0]?.finishReason, text.slice(0, 300));
    throw new AiError("Gemini returned an unreadable answer. Try again.", "BAD_RESPONSE");
  }
  const out = opts.validate.safeParse(parsed);
  if (!out.success) {
    console.error("[ai] answer failed validation", out.error.issues.slice(0, 3));
    throw new AiError("Gemini's answer was incomplete. Try again.", "BAD_RESPONSE");
  }
  return { data: out.data, ...used };
}

export type ToolDeclaration = { name: string; description: string; parameters?: Record<string, unknown> };

/** The AI SDK's Google provider, keyed off the same GEMINI_API_KEY the REST client uses. */
function googleProvider() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new AiError("AI isn't set up yet. Add GEMINI_API_KEY to the server environment.", "NOT_CONFIGURED");
  const base = process.env.GEMINI_BASE_URL?.replace(/\/$/, "");
  return createGoogleGenerativeAI({ apiKey, ...(base ? { baseURL: `${base}/v1beta` } : {}) });
}

/** Gemini tool schemas use UPPERCASE JSON-Schema types; the AI SDK wants standard lowercase. */
function normalizeSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalizeSchema);
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = k === "type" && typeof v === "string" ? v.toLowerCase() : normalizeSchema(v);
    }
    return out;
  }
  return node;
}

/** Convert our Gemini-shaped tool declarations into AI SDK tools backed by `runTool`. */
function toAiTools(decls: ToolDeclaration[], runTool: (name: string, args: Record<string, unknown>) => Promise<unknown>): ToolSet {
  const tools: ToolSet = {};
  for (const d of decls) {
    const schema = normalizeSchema(d.parameters ?? { type: "object", properties: {} }) as Record<string, unknown>;
    tools[d.name] = tool({
      description: d.description,
      inputSchema: jsonSchema(schema),
      execute: async (args) => {
        try {
          return await runTool(d.name, (args ?? {}) as Record<string, unknown>);
        } catch (e) {
          console.error(`[ai] tool ${d.name} failed`, e);
          return { error: e instanceof Error ? e.message : "Tool failed" };
        }
      },
    });
  }
  return tools;
}

/** Our stored history (Gemini shape) → AI SDK model messages, carrying any attached images. */
function toModelMessages(history: GeminiContent[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const c of history) {
    const role = c.role === "model" ? "assistant" : "user";
    const text = c.parts
      .map((p) => p.text ?? "")
      .join("")
      .trim();
    const images = c.parts.filter((p) => p.inlineData);
    if (role === "user" && images.length) {
      const content: ({ type: "text"; text: string } | { type: "file"; mediaType: string; data: string })[] = images.map((p) => ({
        type: "file",
        mediaType: p.inlineData!.mimeType,
        data: p.inlineData!.data,
      }));
      if (text) content.push({ type: "text", text });
      out.push({ role: "user", content });
    } else if (text) {
      out.push({ role, content: text } as ModelMessage);
    }
  }
  return out;
}

/** The AI SDK wraps an exhausted retry in RetryError; classify by the underlying cause. */
const unwrap = (e: unknown): unknown => (RetryError.isInstance(e) ? (e.lastError ?? e) : e);

/** Map an AI SDK / provider error to our AiError codes. */
function mapAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  const err = unwrap(e);
  if (APICallError.isInstance(err)) {
    const status = err.statusCode ?? 0;
    const msg = err.message.slice(0, 300);
    if (status === 429) throw new AiError(`Gemini's rate limit was reached. Wait a minute and try again. (${msg})`, "RATE_LIMITED");
    if (status === 401 || status === 403) throw new AiError(`Google rejected the Gemini API key: ${msg}`, "BAD_KEY");
    return new AiError(`Gemini is unavailable right now (${status}): ${msg}`, "UNAVAILABLE");
  }
  return new AiError(err instanceof Error ? err.message : "Gemini is unavailable right now. Please try again.", "UNAVAILABLE");
}

const isRetryable = (e: unknown) => {
  const err = unwrap(e);
  return APICallError.isInstance(err) && (err.isRetryable || TRY_NEXT.has(err.statusCode ?? 0));
};

/**
 * Chat with function calling, on the Vercel AI SDK: the model may call tools
 * (run on our server against the user's own data) several times before writing
 * its answer. Text streams as it is written and each tool as it is called.
 * `model` can be injected in tests; production uses the Gemini provider with
 * the configured model, falling back to the next model on a pre-stream failure.
 */
export async function chatWithTools(opts: {
  system: string;
  history: GeminiContent[];
  tools: ToolDeclaration[];
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  maxSteps?: number;
  budgetMs?: number;
  /** Stream: text as it is written, and each tool as it is called. */
  onEvent?: (e: { type: "text"; text: string } | { type: "tool"; name: string }) => void;
  /** Tests inject a mock model; omitted in production. */
  model?: LanguageModel;
}): Promise<{ text: string; toolsUsed: string[] } & AiMeta> {
  const messages = toModelMessages(opts.history);
  const tools = toAiTools(opts.tools, opts.runTool);
  const budget = opts.budgetMs ?? 100_000;
  const modelIds = opts.model ? [null] : [...new Set([aiModel(), ...FALLBACK_MODELS])];
  const provider = opts.model ? null : googleProvider();

  let lastErr: unknown;
  for (let i = 0; i < modelIds.length; i++) {
    const last = i === modelIds.length - 1;
    const modelId = modelIds[i];
    const model = opts.model ?? provider!(modelId!);
    const toolsUsed: string[] = [];
    let streamed = "";
    let emitted = false;
    try {
      const result = streamText({
        model,
        system: opts.system,
        messages,
        tools,
        stopWhen: stepCountIs(opts.maxSteps ?? 6),
        temperature: 0.5,
        maxOutputTokens: 8192,
        // We own the retry: fail fast on an overloaded model so our loop falls back to the next one.
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(budget),
      });
      for await (const part of result.fullStream) {
        if (part.type === "text-delta") {
          emitted = true;
          streamed += part.text;
          opts.onEvent?.({ type: "text", text: part.text });
        } else if (part.type === "start-step" && streamed && !streamed.endsWith("\n\n")) {
          // A fresh step after text (e.g. tool round) reads better with a blank line.
          streamed += "\n\n";
          opts.onEvent?.({ type: "text", text: "\n\n" });
        } else if (part.type === "tool-call") {
          emitted = true;
          toolsUsed.push(part.toolName);
          opts.onEvent?.({ type: "tool", name: part.toolName });
        } else if (part.type === "error") {
          throw part.error;
        }
      }
      const text = (streamed.trim() || (await result.text).trim()).trim();
      if (!text) throw new AiError("Gemini returned an empty answer. Try again.", "BAD_RESPONSE");
      return { text, toolsUsed, endpoint: "gemini-api", model: opts.model ? "mock" : modelId! };
    } catch (e) {
      lastErr = e;
      if (!emitted && !last && isRetryable(e)) {
        console.warn(`[ai] ${modelId} → ${(e as Error)?.message ?? e}; trying the next model`);
        continue;
      }
      throw mapAiError(e);
    }
  }
  throw mapAiError(lastErr);
}

/** Minimal Gemini REST client (streamGenerateContent over SSE). No SDK dependency. */
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  [key: string]: unknown;
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiToolDef {
  name: string;
  description: string;
  parameters?: { type: 'object'; properties: Record<string, unknown> };
}

export interface GeminiRequest {
  model: string;
  systemInstruction: string;
  contents: readonly GeminiContent[];
  tools: readonly GeminiToolDef[];
  maxOutputTokens: number;
}

export interface GeminiChunk {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

export class GeminiApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GeminiApiError';
  }
}

export const getGeminiKey = (): string | undefined => process.env.GEMINI_API_KEY || undefined;

/** Yields parsed chunks as they arrive. Throws GeminiApiError on non-2xx. */
export async function* streamGemini(req: GeminiRequest, apiKey: string, signal?: AbortSignal): AsyncGenerator<GeminiChunk> {
  const res = await fetch(`${API_BASE}/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.systemInstruction }] },
      contents: req.contents,
      tools: [{ functionDeclarations: req.tools }],
      generationConfig: { maxOutputTokens: req.maxOutputTokens },
    }),
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new GeminiApiError(res.status, detail.slice(0, 500));
  }

  const decoder = new TextDecoder();
  let buffer = '';
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(bytes, { stream: true });
    let end: number;
    while ((end = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, '');
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (data) yield JSON.parse(data) as GeminiChunk;
    }
  }
}

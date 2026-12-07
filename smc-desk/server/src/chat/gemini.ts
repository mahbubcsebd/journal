/** Google Generative AI provider for the chat assistant, on the Vercel AI SDK. */
import { createGoogleGenerativeAI } from '@ai-sdk/google';

/** Tool shape the assistant declares (JSON-Schema parameters; Gemini-compatible). */
export interface GeminiToolDef {
  name: string;
  description: string;
  parameters?: { type: 'object'; properties: Record<string, unknown> };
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

/**
 * Provider bound to our own GEMINI_API_KEY, overriding the SDK's default
 * env name (GOOGLE_GENERATIVE_AI_API_KEY) so the existing key is reused.
 */
export function googleProvider(apiKey: string) {
  return createGoogleGenerativeAI({ apiKey });
}

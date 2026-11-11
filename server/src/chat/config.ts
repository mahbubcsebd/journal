/** Chat assistant settings. Everything tunable comes from env; defaults suit personal use. */
export const CHAT_MODEL = process.env.CHAT_MODEL ?? 'claude-sonnet-5-5';
export const CHAT_MAX_TOKENS = 4096;
/** Tool-call rounds per user message before the agent must answer. */
export const MAX_TOOL_ROUNDS = 6;
/** Most recent turns accepted from the client. */
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_MESSAGE_CHARS = 4000;
/** Cap on one tool result sent back to the model. */
export const MAX_TOOL_RESULT_CHARS = 12_000;
export const RATE_LIMIT_PER_MINUTE = Number(process.env.CHAT_RATE_PER_MIN ?? 12);
export const DAILY_MESSAGE_LIMIT = Number(process.env.CHAT_DAILY_LIMIT ?? 300);

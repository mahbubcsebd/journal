import { z } from 'zod';
import { TIMEFRAMES, type AlertCondition, type Dir, type Emotion, type Grade, type TF } from './types.js';

export const tfSchema = z.enum(TIMEFRAMES as [TF, ...TF[]]);
export const dirSchema = z.enum(['bull', 'bear'] as const satisfies readonly Dir[]);
export const gradeSchema = z.enum(['A', 'B', 'C'] as const satisfies readonly Grade[]);
export const emotionSchema = z.enum(['calm', 'confident', 'fomo', 'revenge', 'fear', 'bored'] as const satisfies readonly Emotion[]);
export const alertConditionSchema = z.enum(['above', 'below', 'zone_ob', 'zone_fvg'] as const satisfies readonly AlertCondition[]);

const optionalPositiveNumber = z
  .string()
  .trim()
  .min(1)
  .transform((v) => Number(v))
  .refine((n) => Number.isFinite(n) && n > 0, { message: 'Must be a positive number' })
  .optional();

const optionalNonNegative = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .transform((v) => Number(v))
    .refine((n) => Number.isFinite(n) && n >= 0 && n <= max, { message: `Must be between 0 and ${max}` })
    .optional();

const optionalBool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional();

/** Build strict request schemas bound to the active provider's symbol list. */
export function makeServerSchemas(symbols: readonly string[]) {
  const defaultSymbol = symbols[0] ?? 'XAUUSD';
  const symbolSchema = z
    .string()
    .trim()
    .min(1)
    .refine((s) => symbols.includes(s), { message: 'Unknown symbol' });

  const positionSizeQuery = z.strictObject({
    symbol: symbolSchema.default(defaultSymbol),
    entry: z.coerce.number().finite().positive(),
    stop: z.coerce.number().finite().positive(),
    balance: z.coerce.number().finite().positive(),
    riskPct: z.coerce.number().finite().positive().max(100),
  });

  const newsQuery = z.strictObject({
    symbol: symbolSchema.default(defaultSymbol),
  });

  const analysisQuery = z.strictObject({
    symbol: symbolSchema.default(defaultSymbol),
    tf: tfSchema.default('M15'),
    until: optionalPositiveNumber,
  });

  const reactionQuery = z.strictObject({
    symbol: symbolSchema.default(defaultSymbol),
    tf: tfSchema.default('M15'),
  });

  const backtestQuery = z.strictObject({
    symbol: symbolSchema.default(defaultSymbol),
    tf: tfSchema.default('M15'),
    spread: optionalNonNegative(1000),
    commissionR: optionalNonNegative(2),
    partialTp: optionalBool,
    breakEven: optionalBool,
    killzone: optionalBool,
    sniperOnly: optionalBool,
  });

  const forwardQuery = z.strictObject({
    symbol: symbolSchema.default(defaultSymbol),
    tf: tfSchema.default('M15'),
    since: z.coerce.number().int().min(0).optional(),
    spread: optionalNonNegative(1000),
    commissionR: optionalNonNegative(2),
  });

  const swingForwardQuery = z.strictObject({
    symbol: symbolSchema.default(defaultSymbol),
    tf: tfSchema.default('H4'),
    lookback: z.coerce.number().int().min(2).max(200).default(20),
    targetR: z.coerce.number().finite().min(0.5).max(10).default(2),
    stopMode: z.enum(['mid', 'opp']).default('mid'),
    since: z.coerce.number().int().min(0).optional(),
    spread: optionalNonNegative(1000),
    commissionR: optionalNonNegative(2),
  });

  const scanQuery = z.strictObject({
    tfs: z
      .string()
      .default('M15,H1,H4')
      .transform((raw) =>
        raw
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      )
      .pipe(z.array(tfSchema).min(1)),
  });

  const tradeIdParams = z.strictObject({
    id: z.string().trim().min(1).max(128),
  });

  const snapshotSchema = z.strictObject({
    entryMode: z.enum(['limit', 'confirm']),
    checks: z.strictObject({
      trend: z.boolean(),
      confirm: z.boolean(),
      lot: z.boolean(),
      news: z.boolean(),
      spread: z.boolean().optional(),
    }),
    dat: z.strictObject({ d: z.boolean(), a: z.boolean(), t: z.boolean() }).optional(),
    datVerdict: z.enum(['ready', 'wait', 'avoid']).optional(),
    pattern: z.string().max(40).optional(),
    spreadPct: z.number().finite().nonnegative().optional(),
  });

  const createTradeBody = z
    .strictObject({
      symbol: symbolSchema,
      tf: tfSchema,
      dir: dirSchema,
      grade: gradeSchema.nullable().optional().default(null),
      entry: z.number().finite().positive(),
      stop: z.number().finite().positive(),
      target: z.number().finite().positive(),
      emotion: emotionSchema.optional().default('calm'),
      note: z.string().max(2000).optional().default(''),
      snapshot: snapshotSchema.optional(),
      chartImage: z
        .string()
        .max(400_000)
        .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, { message: 'Invalid image data URL' })
        .optional(),
    })
    .superRefine((v, ctx) => {
      const valid = v.dir === 'bull' ? v.stop < v.entry && v.entry < v.target : v.target < v.entry && v.entry < v.stop;
      if (!valid) {
        ctx.addIssue({
          code: 'custom',
          message: v.dir === 'bull' ? 'A buy needs stop < entry < target' : 'A sell needs target < entry < stop',
        });
      }
    });

  const patchTradeBody = z
    .strictObject({
      note: z.string().max(2000).optional(),
      emotion: emotionSchema.optional(),
      status: z.literal('closed').optional(),
      resultR: z.number().finite().optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: 'Provide at least one field to update' });

  const wsSubscribe = z.strictObject({
    type: z.literal('subscribe'),
    symbol: symbolSchema,
    tf: tfSchema,
  });

  const accountQuery = z.strictObject({
    days: z.coerce.number().int().min(1).max(90).optional(),
  });

  const createAlertBody = z
    .strictObject({
      symbol: symbolSchema,
      tf: tfSchema,
      condition: alertConditionSchema,
      targetPrice: z.number().finite().positive().nullable().optional().default(null),
      note: z.string().max(300).optional().default(''),
    })
    .superRefine((v, ctx) => {
      if ((v.condition === 'above' || v.condition === 'below') && (v.targetPrice === null || !Number.isFinite(v.targetPrice))) {
        ctx.addIssue({
          code: 'custom',
          message: 'Price alert requires a targetPrice',
        });
      }
    });

  const patchAlertBody = z
    .strictObject({
      active: z.boolean().optional(),
      note: z.string().max(300).optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: 'Provide at least one field to update' });

  const pushSubscribeBody = z.strictObject({
    endpoint: z.string().url().max(2000),
    keys: z.strictObject({
      p256dh: z.string().min(10).max(500),
      auth: z.string().min(6).max(200),
    }),
  });

  const pushUnsubscribeBody = z.strictObject({
    endpoint: z.string().url().max(2000),
  });

  const explainBody = z.strictObject({
    symbol: symbolSchema,
    tf: tfSchema,
    lang: z.enum(['en', 'bn']).default('en'),
    until: z.coerce.number().int().positive().optional(),
  });

  return {
    accountQuery,
    newsQuery,
    positionSizeQuery,
    riskGuardQuery: riskGuardQuerySchema,
    analysisQuery,
    reactionQuery,
    backtestQuery,
    forwardQuery,
    swingForwardQuery,
    scanQuery,
    tradeIdParams,
    createTradeBody,
    patchTradeBody,
    wsSubscribe,
    createAlertBody,
    patchAlertBody,
    pushSubscribeBody,
    pushUnsubscribeBody,
    explainBody,
  };
}

export const riskGuardQuerySchema = z.strictObject({
  dayStartSec: z.coerce.number().int().min(0).optional(),
  maxTrades: z.coerce.number().int().min(0).max(100).default(3),
  maxLossR: z.coerce.number().finite().min(0).max(50).default(2),
  balance: z.coerce.number().finite().min(0).max(100_000_000).default(0),
  riskPct: z.coerce.number().finite().min(0.05).max(25).default(1),
  cooldownLosses: z.coerce.number().int().min(0).max(10).default(0),
  cooldownMin: z.coerce.number().int().min(0).max(1440).default(0),
});

export const strengthQuerySchema = z.strictObject({
  tf: tfSchema.default('H1'),
  lookback: z.coerce.number().int().min(4).max(200).default(24),
});

export const bridgeCandleTupleSchema = z.tuple([
  z.number().int().nonnegative(),
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
  z.number().int().nonnegative(),
]);

export const bridgeErrorSchema = z.strictObject({
  error: z.string().min(1),
});

export const bridgeSuccessSchema = z.strictObject({
  symbol: z.string().min(1),
  digits: z.number().int().min(0).max(10),
  candles: z.array(bridgeCandleTupleSchema),
});

export const bridgeCandlesResponseSchema = z.union([bridgeErrorSchema, bridgeSuccessSchema]);

export const bridgeSymbolInfoSchema = z.strictObject({
  symbol: z.string().min(1),
  digits: z.number().int().min(0).max(10),
  tradeTickValue: z.number().finite().nonnegative(),
  tradeTickSize: z.number().finite().positive(),
  tradeContractSize: z.number().finite().positive(),
  volumeMin: z.number().finite().positive(),
  volumeMax: z.number().finite().positive(),
  volumeStep: z.number().finite().positive(),
  currencyProfit: z.string().min(1),
  spread: z.number().finite().nonnegative().optional(),
});

export const bridgeSymbolInfoResponseSchema = z.union([bridgeErrorSchema, bridgeSymbolInfoSchema]);

export const bridgeAccountSummarySchema = z.strictObject({
  login: z.number().int().nonnegative(),
  server: z.string(),
  currency: z.string().min(1),
  leverage: z.number().int().nonnegative(),
  balance: z.number().finite(),
  equity: z.number().finite(),
  margin: z.number().finite().nonnegative(),
  marginFree: z.number().finite(),
  profit: z.number().finite(),
});

export const bridgeOpenPositionSchema = z.strictObject({
  ticket: z.number().int().positive(),
  symbol: z.string().min(1),
  dir: dirSchema,
  volume: z.number().finite().positive(),
  priceOpen: z.number().finite().positive(),
  priceCurrent: z.number().finite().positive(),
  sl: z.number().finite().positive().nullable(),
  tp: z.number().finite().positive().nullable(),
  profit: z.number().finite(),
  swap: z.number().finite(),
  time: z.number().int().nonnegative(),
  digits: z.number().int().min(0).max(10),
  comment: z.string(),
});

export const bridgeMt5DealSchema = z.strictObject({
  ticket: z.number().int().positive(),
  positionId: z.number().int().positive(),
  symbol: z.string().min(1),
  side: z.enum(['buy', 'sell']),
  entry: z.number().int().min(0).max(3),
  volume: z.number().finite().positive(),
  price: z.number().finite().positive(),
  profit: z.number().finite(),
  commission: z.number().finite(),
  swap: z.number().finite(),
  time: z.number().int().nonnegative(),
  digits: z.number().int().min(0).max(10),
  comment: z.string(),
});

export const bridgeAccountSuccessSchema = z.strictObject({
  account: bridgeAccountSummarySchema,
  positions: z.array(bridgeOpenPositionSchema),
  deals: z.array(bridgeMt5DealSchema),
});

export const bridgeAccountResponseSchema = z.union([bridgeErrorSchema, bridgeAccountSuccessSchema]);

export const rawNewsEventSchema = z.object({
  title: z.string(),
  country: z.string(),
  date: z.string(),
  impact: z.string(),
  forecast: z.string().optional(),
  previous: z.string().optional(),
});

export const rawNewsFeedSchema = z.array(rawNewsEventSchema);

export function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ');
}

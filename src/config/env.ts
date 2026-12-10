/**
 * Environment configuration with Zod validation.
 * The application will refuse to start if any required variable is missing.
 */
import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  // Server
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),

  // Database
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL URL'),

  // Redis
  REDIS_URL: z.string().default('redis://localhost:6379'),
  CACHE_TTL: z.coerce.number().int().positive().default(3600),

  // AI Providers
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  DEFAULT_PROVIDER: z.enum(['openai', 'claude', 'openrouter', 'groq']).default('openai'),
  FALLBACK_PROVIDER: z.enum(['openai', 'claude', 'openrouter', 'groq']).default('openai'),

  // Embedding model for semantic cache
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),

  // Semantic Cache
  SEMANTIC_CACHE_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  SEMANTIC_CACHE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.85),
  SEMANTIC_CACHE_TTL: z.coerce.number().int().positive().default(86400), // 24 hours in seconds

  // Cost calculation — naive model for savings comparison (most expensive)
  NAIVE_COST_MODEL: z.string().default('gpt-4o'),

  // Rate Limiting
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),

  // Logging
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

type Env = z.infer<typeof envSchema>;

function validateEnv(): Env {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.format();
    console.error('❌ Invalid environment configuration:');
    console.error(JSON.stringify(formatted, null, 2));
    process.exit(1);
  }

  return result.data;
}

export const env = validateEnv();
export type { Env };

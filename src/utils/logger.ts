/**
 * Structured logger using Pino.
 * Wraps pino with context-aware child loggers.
 */
import pino from 'pino';
import { env } from '../config/env';

export const logger = pino({
  level: env.LOG_LEVEL,
  transport:
    env.NODE_ENV === 'development'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        }
      : undefined,
  base: {
    service: 'llm-cost-optimizer',
    env: env.NODE_ENV,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

/**
 * Creates a child logger with request-scoped context.
 */
export function createRequestLogger(context: Record<string, unknown>) {
  return logger.child(context);
}

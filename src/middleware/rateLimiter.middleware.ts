/**
 * Rate Limiter Middleware
 *
 * Per-user rate limiting using @fastify/rate-limit with Redis store.
 * Configurable limits via environment variables.
 *
 * This file exports a rate-limit plugin configuration to be registered
 * on a per-route basis for fine-grained control.
 */
import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Registers the global rate limiter on the Fastify instance.
 * Uses the authenticated user ID as the rate limit key when available,
 * falling back to the IP address.
 */
export async function registerRateLimiter(app: FastifyInstance): Promise<void> {
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,

    // Key by user ID when authenticated, otherwise by IP
    keyGenerator: (request) => {
      const userId = request.authenticatedUser?.id;
      return userId ?? (request.ip || 'anonymous');
    },

    errorResponseBuilder: (_request, context) => {
      logger.warn(
        {
          userId: _request.authenticatedUser?.id,
          ip: _request.ip,
          limit: context.max,
        },
        'Rate limit exceeded',
      );

      return {
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many requests. Limit: ${context.max} requests per ${env.RATE_LIMIT_WINDOW_MS / 1000}s`,
        retryAfter: context.after,
      };
    },
  });
}

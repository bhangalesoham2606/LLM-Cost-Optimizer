/**
 * Rate Limiter Middleware
 *
 * Per-user/key rate limiting using @fastify/rate-limit.
 */
import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { env } from '../config/env';
import { hashApiKey } from '../utils/hash';
import { logger } from '../utils/logger';

export async function registerRateLimiter(app: FastifyInstance): Promise<void> {
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,

    keyGenerator: (request) => {
      const userId = request.authenticatedUser?.id;
      if (userId) return userId;
      const apiKey = request.headers['x-api-key'];
      if (typeof apiKey === 'string' && apiKey.trim().length > 0) {
        return `key:${hashApiKey(apiKey)}`;
      }
      return request.ip || 'anonymous';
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

/**
 * Auth Middleware
 *
 * Validates the x-api-key header against stored API keys in the database.
 * Attaches the resolved user to the request context on success.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../config/db';
import { logger } from '../utils/logger';

// Extend FastifyRequest to carry the authenticated user
declare module 'fastify' {
  interface FastifyRequest {
    authenticatedUser?: {
      id: string;
      apiKey: string;
    };
  }
}

export async function authMiddleware(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const apiKey = request.headers['x-api-key'];

  if (!apiKey || typeof apiKey !== 'string' || apiKey.trim() === '') {
    reply.code(401).send({
      error: 'UNAUTHORIZED',
      message: 'Missing or invalid x-api-key header',
    });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { apiKey: apiKey.trim() },
      select: { id: true, apiKey: true },
    });

    if (!user) {
      logger.warn({ apiKey: apiKey.slice(0, 8) + '...' }, 'Invalid API key');
      reply.code(401).send({
        error: 'UNAUTHORIZED',
        message: 'Invalid API key',
      });
      return;
    }

    // Attach user to request context
    request.authenticatedUser = user;
  } catch (err) {
    logger.error({ err }, 'Auth middleware database error');
    reply.code(503).send({
      error: 'SERVICE_UNAVAILABLE',
      message: 'Authentication service temporarily unavailable',
    });
  }
}

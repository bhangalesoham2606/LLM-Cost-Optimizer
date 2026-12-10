/**
 * Auth Middleware
 *
 * Validates the x-api-key header using SHA-256 key hashes against the ApiKey
 * table (with fallback to User.apiKey for legacy keys). Enforces revocation
 * checks and attaches the authenticated user context without logging secrets.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../config/db';
import { hashApiKey } from '../utils/hash';
import { logger } from '../utils/logger';

declare module 'fastify' {
  interface FastifyRequest {
    authenticatedUser?: {
      id: string;
      role: string;
      email?: string | null;
      apiKeyId?: string;
      permissions: string[];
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

  const trimmedKey = apiKey.trim();
  const keyHash = hashApiKey(trimmedKey);

  try {
    // Primary lookup: hashed ApiKey table
    const apiKeyRecord = await prisma.apiKey.findUnique({
      where: { keyHash },
      select: {
        id: true,
        revokedAt: true,
        permissions: true,
        user: {
          select: { id: true, role: true, email: true },
        },
      },
    });

    if (apiKeyRecord) {
      if (apiKeyRecord.revokedAt) {
        logger.warn({ keyId: apiKeyRecord.id }, 'Rejected revoked API key');
        reply.code(401).send({
          error: 'UNAUTHORIZED',
          message: 'API key has been revoked',
        });
        return;
      }

      request.authenticatedUser = {
        id: apiKeyRecord.user.id,
        role: apiKeyRecord.user.role,
        email: apiKeyRecord.user.email,
        apiKeyId: apiKeyRecord.id,
        permissions: apiKeyRecord.permissions,
      };

      void prisma.apiKey
        .update({
          where: { id: apiKeyRecord.id },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => {});
      return;
    }

    // Legacy fallback: User.apiKey (for pre-migration keys)
    const legacyUser = await prisma.user.findUnique({
      where: { apiKey: trimmedKey },
      select: { id: true, role: true, email: true },
    });

    if (!legacyUser) {
      logger.warn('Rejected invalid API key');
      reply.code(401).send({
        error: 'UNAUTHORIZED',
        message: 'Invalid API key',
      });
      return;
    }

    request.authenticatedUser = {
      id: legacyUser.id,
      role: legacyUser.role,
      email: legacyUser.email,
      permissions: ['generate', 'analytics', 'cache', 'budgets', 'keys'],
    };
  } catch (err) {
    logger.error({ err }, 'Auth middleware database error');
    reply.code(503).send({
      error: 'SERVICE_UNAVAILABLE',
      message: 'Authentication service temporarily unavailable',
    });
  }
}

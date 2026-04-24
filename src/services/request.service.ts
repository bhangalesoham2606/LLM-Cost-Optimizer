/**
 * Request Service — Database persistence for completed requests.
 * Updated to persist naiveCost, savings, and cacheType fields.
 */
import { prisma } from '../config/db';
import { logger } from '../utils/logger';
import type { OptimizerResult } from '../types/request.types';

interface SaveRequestParams {
  userId: string;
  prompt: string;
  optimizedPrompt: string;
  priority: string;
  result: OptimizerResult;
}

export class RequestService {
  /**
   * Persists a completed request to the database.
   * Errors are logged but never thrown — logging failure must never break the client response.
   */
  async save(params: SaveRequestParams): Promise<void> {
    const { userId, prompt, optimizedPrompt, priority, result } = params;

    try {
      await prisma.request.create({
        data: {
          userId,
          prompt,
          optimizedPrompt,
          priority,
          model: result.modelUsed,
          provider: result.provider,
          tokensInput: result.tokensInput,
          tokensOutput: result.tokensOutput,
          tokensTotal: result.tokensTotal,
          cost: result.actualCost,
          estimatedCost: result.estimatedCost,
          naiveCost: result.naiveCost,
          savings: result.savings,
          cached: result.cached,
          cacheType: result.cacheType,
          latencyMs: result.latencyMs,
        },
      });

      logger.debug(
        {
          userId,
          model: result.modelUsed,
          cost: result.actualCost,
          savings: result.savings,
          cacheType: result.cacheType ?? 'none',
        },
        'Request saved to database',
      );
    } catch (err) {
      logger.error({ err, userId }, 'Failed to save request to database');
    }
  }

  async getByUser(userId: string, limit = 20) {
    return prisma.request.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        model: true,
        tokensTotal: true,
        cost: true,
        savings: true,
        cached: true,
        cacheType: true,
        latencyMs: true,
        createdAt: true,
      },
    });
  }
}

export const requestService = new RequestService();

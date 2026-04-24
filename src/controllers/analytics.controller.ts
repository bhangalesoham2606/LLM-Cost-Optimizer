/**
 * Analytics Controller
 * Updated to return the full enhanced analytics payload including savings and semantic cache stats.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { analyticsService } from '../services/analytics.service';
import { logger } from '../utils/logger';

const analyticsQuerySchema = z.object({
  userId: z.string().optional(),
  days: z.coerce.number().min(1).max(365).optional().default(30),
});

export async function analyticsController(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const parsed = analyticsQuerySchema.safeParse(request.query);

  if (!parsed.success) {
    reply.code(400).send({
      error: 'VALIDATION_ERROR',
      message: 'Invalid query parameters',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { userId, days } = parsed.data;
  const since = new Date();
  since.setDate(since.getDate() - (days ?? 30));

  try {
    const summary = await analyticsService.getSummary({ userId, since });
    reply.code(200).send(summary);
  } catch (err) {
    logger.error({ err }, 'Analytics query failed');
    reply.code(500).send({ error: 'ANALYTICS_ERROR', message: 'Failed to retrieve analytics data' });
  }
}

export async function topUsersController(
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  try {
    const topUsers = await analyticsService.getTopUsersByCost(10);
    reply.code(200).send({ topUsers });
  } catch (err) {
    logger.error({ err }, 'Top users query failed');
    reply.code(500).send({ error: 'ANALYTICS_ERROR', message: 'Query failed' });
  }
}

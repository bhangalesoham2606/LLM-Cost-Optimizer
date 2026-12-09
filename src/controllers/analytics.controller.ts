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
    const dailyVolumeRaw = await analyticsService.getDailyVolume(days ?? 30);
    
    // Group daily volume by date string to build a chart
    const volumeMap = new Map<string, { requests: number, cost: number, tokens: number }>();
    
    for (const req of dailyVolumeRaw) {
      const dateStr = req.createdAt.toISOString().split('T')[0];
      if (!volumeMap.has(dateStr)) {
        volumeMap.set(dateStr, { requests: 0, cost: 0, tokens: 0 });
      }
      const day = volumeMap.get(dateStr)!;
      day.requests++;
      day.cost += req.cost;
    }
    
    // Convert to array sorted by date
    const dailyVolume = Array.from(volumeMap.entries())
      .map(([date, data]) => ({ date, ...data }))
      .sort((a, b) => a.date.localeCompare(b.date));

    reply.code(200).send({ ...summary, dailyVolume });
  } catch (err) {
    logger.error({ err }, 'Analytics query failed');
    reply.code(500).send({ error: 'ANALYTICS_ERROR', message: 'Failed to retrieve top users' });
  }
}

export async function historyController(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const userId = request.authenticatedUser?.id;
  if (!userId) {
    reply.code(401).send({ error: 'UNAUTHORIZED' });
    return;
  }
  try {
    const { requestService } = await import('../services/request.service');
    const history = await requestService.getByUser(userId, 50);
    reply.code(200).send(history);
  } catch (err) {
    logger.error({ err }, 'History query failed');
    reply.code(500).send({ error: 'HISTORY_ERROR' });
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

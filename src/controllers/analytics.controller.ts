/**
 * Analytics Controller — Tenant-isolated analytics summary, daily trends, and exports.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { analyticsService } from '../services/analytics.service';
import { requestService } from '../services/request.service';
import { logger } from '../utils/logger';

const analyticsQuerySchema = z.object({
  userId: z.string().optional(),
  days: z.coerce.number().min(1).max(365).optional().default(30),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
});

function resolveScopedUserId(request: FastifyRequest, requestedUserId?: string): string | undefined {
  const auth = request.authenticatedUser;
  if (!auth) return undefined;
  if (auth.role === 'admin' && requestedUserId) {
    return requestedUserId;
  }
  return auth.id;
}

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

  const scopedUserId = resolveScopedUserId(request, parsed.data.userId);
  if (!scopedUserId) {
    reply.code(401).send({ error: 'UNAUTHORIZED' });
    return;
  }

  const { days, startDate, endDate, provider, model } = parsed.data;
  const until = endDate ? new Date(endDate) : new Date();
  const since = startDate
    ? new Date(startDate)
    : new Date(until.getTime() - (days ?? 30) * 86_400_000);

  if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime())) {
    reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid date range' });
    return;
  }

  try {
    const [summary, dailyVolume] = await Promise.all([
      analyticsService.getSummary({
        userId: scopedUserId,
        since,
        until,
        provider: provider || undefined,
        model: model || undefined,
      }),
      analyticsService.getDailyVolume(days ?? 30, scopedUserId, {
        since,
        until,
        provider: provider || undefined,
        model: model || undefined,
      }),
    ]);

    reply.code(200).send({ ...summary, dailyVolume });
  } catch (err) {
    logger.error({ err }, 'Analytics query failed');
    reply.code(500).send({ error: 'ANALYTICS_ERROR', message: 'Failed to retrieve analytics' });
  }
}

export async function analyticsExportController(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const parsed = analyticsQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid query parameters' });
    return;
  }

  const scopedUserId = resolveScopedUserId(request, parsed.data.userId);
  if (!scopedUserId) {
    reply.code(401).send({ error: 'UNAUTHORIZED' });
    return;
  }

  const { days, startDate, endDate, provider, model } = parsed.data;
  const until = endDate ? new Date(endDate) : new Date();
  const since = startDate
    ? new Date(startDate)
    : new Date(until.getTime() - (days ?? 30) * 86_400_000);

  const dailyVolume = await analyticsService.getDailyVolume(days ?? 30, scopedUserId, {
    since,
    until,
    provider: provider || undefined,
    model: model || undefined,
  });

  const header = 'date,requests,cost_usd,naive_cost_usd,savings_usd,tokens';
  const rows = dailyVolume.map(
    (d) => `${d.date},${d.requests},${d.cost},${d.naiveCost},${d.savings},${d.tokens}`,
  );
  const csv = [header, ...rows].join('\n');

  reply
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', 'attachment; filename="llm-cost-analytics.csv"')
    .code(200)
    .send(csv);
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
    const history = await requestService.getByUser(userId, 50);
    reply.code(200).send(history);
  } catch (err) {
    logger.error({ err }, 'History query failed');
    reply.code(500).send({ error: 'HISTORY_ERROR' });
  }
}

export async function topUsersController(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (request.authenticatedUser?.role !== 'admin') {
    reply.code(403).send({ error: 'FORBIDDEN', message: 'Admin role required' });
    return;
  }
  try {
    const topUsers = await analyticsService.getTopUsersByCost(10);
    reply.code(200).send({ topUsers });
  } catch (err) {
    logger.error({ err }, 'Top users query failed');
    reply.code(500).send({ error: 'ANALYTICS_ERROR', message: 'Query failed' });
  }
}

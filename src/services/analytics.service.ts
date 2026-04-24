/**
 * Analytics Service — Aggregated cost, usage, and savings reporting.
 * Updated with semantic cache hit rate and total savings metrics.
 */
import { prisma } from '../config/db';
import type { AnalyticsResponse, ModelDistribution, ProviderName } from '../types/request.types';

interface AnalyticsFilter {
  userId?: string;
  since?: Date;
}

export class AnalyticsService {
  async getSummary(filter: AnalyticsFilter = {}): Promise<AnalyticsResponse> {
    const where = {
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.since ? { createdAt: { gte: filter.since } } : {}),
    };

    // Run all DB queries in parallel
    const [aggregate, modelGroups, providerGroups, exactCacheCount, semanticCacheCount] =
      await Promise.all([
        prisma.request.aggregate({
          where,
          _count: { id: true },
          _sum: { cost: true, tokensTotal: true, estimatedCost: true, savings: true, naiveCost: true },
          _avg: { cost: true, latencyMs: true, savings: true },
        }),

        prisma.request.groupBy({
          by: ['model'],
          where,
          _count: { id: true },
          orderBy: { _count: { id: 'desc' } },
        }),

        prisma.request.groupBy({
          by: ['provider'],
          where,
          _count: { id: true },
        }),

        // Exact cache hits (Redis)
        prisma.request.count({
          where: { ...where, cacheType: 'exact' },
        }),

        // Semantic cache hits
        prisma.request.count({
          where: { ...where, cacheType: 'semantic' },
        }),
      ]);

    const totalRequests = aggregate._count.id;
    const totalCost = Number((aggregate._sum.cost ?? 0).toFixed(6));
    const totalSavings = Number((aggregate._sum.savings ?? 0).toFixed(6));
    const avgCostPerRequest = totalRequests > 0
      ? Number(((aggregate._avg.cost ?? 0)).toFixed(8))
      : 0;
    const avgSavingsPercent = totalRequests > 0
      ? Number(((totalSavings / Math.max(aggregate._sum.naiveCost ?? 1, 0.000001)) * 100).toFixed(2))
      : 0;

    const totalCachedRequests = exactCacheCount + semanticCacheCount;
    const cacheHitRate = totalRequests > 0
      ? Number(((totalCachedRequests / totalRequests) * 100).toFixed(2))
      : 0;
    const semanticCacheHitRate = totalRequests > 0
      ? Number(((semanticCacheCount / totalRequests) * 100).toFixed(2))
      : 0;

    const modelDistribution: ModelDistribution = {};
    for (const group of modelGroups) {
      modelDistribution[group.model] = group._count.id;
    }

    const providerDistribution = {} as Record<ProviderName, number>;
    for (const group of providerGroups) {
      providerDistribution[group.provider as ProviderName] = group._count.id;
    }

    return {
      totalRequests,
      totalCost,
      avgCostPerRequest,
      totalSavings,
      avgSavingsPercent,
      cachedRequests: totalCachedRequests,
      exactCacheHits: exactCacheCount,
      semanticCacheHits: semanticCacheCount,
      cacheHitRate,
      semanticCacheHitRate,
      totalTokensUsed: aggregate._sum.tokensTotal ?? 0,
      modelDistribution,
      providerDistribution,
    };
  }

  async getTopUsersByCost(limit = 10) {
    return prisma.request.groupBy({
      by: ['userId'],
      _sum: { cost: true, savings: true },
      _count: { id: true },
      orderBy: { _sum: { cost: 'desc' } },
      take: limit,
    });
  }

  async getDailyVolume(days = 30) {
    const since = new Date();
    since.setDate(since.getDate() - days);

    return prisma.request.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true, cost: true, savings: true, model: true, cached: true, cacheType: true },
      orderBy: { createdAt: 'asc' },
    });
  }
}

export const analyticsService = new AnalyticsService();

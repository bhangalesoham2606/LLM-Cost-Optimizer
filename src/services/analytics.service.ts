/**
 * Analytics Service — Aggregated cost, savings breakdown, provider/model
 * performance, period-over-period comparisons, and SQL-backed daily series.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import type { AnalyticsResponse, ModelDistribution } from '../types/request.types';

export interface AnalyticsFilter {
  userId?: string;
  since?: Date;
  until?: Date;
  provider?: string;
  model?: string;
}

export interface PeriodDelta {
  previousRequests: number;
  previousCost: number;
  previousSavings: number;
  previousCacheHitRate: number;
  previousTokensUsed: number;
  previousAvgLatencyMs: number;
  requestsChangePct: number;
  costChangePct: number;
  savingsChangePct: number;
  cacheHitRateChangePct: number;
  tokensChangePct: number;
  latencyChangePct: number;
}

export interface RichAnalyticsSummary extends AnalyticsResponse {
  avgLatencyMs: number;
  errorCount: number;
  errorRate: number;
  naiveTotalCost: number;
  savingsBreakdown: {
    exactCache: number;
    semanticCache: number;
    routing: number;
    promptOptimization: number;
  };
  providerPerformance: Array<{
    provider: string;
    requests: number;
    tokens: number;
    cost: number;
    avgLatencyMs: number;
    successRate: number;
  }>;
  modelPerformance: Array<{
    model: string;
    provider: string;
    requests: number;
    tokensInput: number;
    tokensOutput: number;
    avgLatencyMs: number;
    totalCost: number;
    costPerRequest: number;
  }>;
  periodComparison: PeriodDelta;
}

function calcPctDelta(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / previous) * 100).toFixed(2));
}

export class AnalyticsService {
  private buildWhere(filter: AnalyticsFilter): Prisma.RequestWhereInput {
    return {
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.provider ? { provider: filter.provider } : {}),
      ...(filter.model ? { model: filter.model } : {}),
      ...(filter.since || filter.until
        ? {
            createdAt: {
              ...(filter.since ? { gte: filter.since } : {}),
              ...(filter.until ? { lte: filter.until } : {}),
            },
          }
        : {}),
    };
  }

  async getSummary(filter: AnalyticsFilter = {}): Promise<RichAnalyticsSummary> {
    const where = this.buildWhere(filter);

    const now = filter.until ?? new Date();
    const since = filter.since ?? new Date(now.getTime() - 30 * 86_400_000);
    const windowMs = Math.max(86_400_000, now.getTime() - since.getTime());
    const prevSince = new Date(since.getTime() - windowMs);
    const prevWhere = this.buildWhere({
      ...filter,
      since: prevSince,
      until: since,
    });

    const [
      aggregate,
      modelGroups,
      providerGroups,
      providerSuccessGroups,
      exactCacheAgg,
      semanticCacheAgg,
      routingSavingsAgg,
      promptSavingsAgg,
      errorCount,
      prevAggregate,
      prevCachedCount,
    ] = await Promise.all([
      prisma.request.aggregate({
        where,
        _count: { id: true },
        _sum: {
          cost: true,
          tokensTotal: true,
          tokensInput: true,
          tokensOutput: true,
          estimatedCost: true,
          savings: true,
          naiveCost: true,
        },
        _avg: { cost: true, latencyMs: true, savings: true },
      }),

      prisma.request.groupBy({
        by: ['model', 'provider'],
        where,
        _count: { id: true },
        _sum: { cost: true, tokensInput: true, tokensOutput: true },
        _avg: { latencyMs: true },
        orderBy: { _count: { id: 'desc' } },
      }),

      prisma.request.groupBy({
        by: ['provider'],
        where,
        _count: { id: true },
        _sum: { cost: true, tokensTotal: true },
        _avg: { latencyMs: true },
      }),

      prisma.request.groupBy({
        by: ['provider'],
        where: { ...where, status: 'success' },
        _count: { id: true },
      }),

      prisma.request.aggregate({
        where: { ...where, cacheType: 'exact' },
        _count: { id: true },
        _sum: { savings: true },
      }),

      prisma.request.aggregate({
        where: { ...where, cacheType: 'semantic' },
        _count: { id: true },
        _sum: { savings: true },
      }),

      prisma.request.aggregate({
        where: { ...where, cached: false, savingsSource: 'routing' },
        _sum: { savings: true },
      }),

      prisma.request.aggregate({
        where: { ...where, cached: false, savingsSource: 'prompt_optimization' },
        _sum: { savings: true },
      }),

      prisma.request.count({
        where: { ...where, status: { not: 'success' } },
      }),

      prisma.request.aggregate({
        where: prevWhere,
        _count: { id: true },
        _sum: { cost: true, savings: true, tokensTotal: true },
        _avg: { latencyMs: true },
      }),

      prisma.request.count({
        where: { ...prevWhere, cached: true },
      }),
    ]);

    const totalRequests = aggregate._count.id;
    const totalCost = Number((aggregate._sum.cost ?? 0).toFixed(6));
    const totalSavings = Number((aggregate._sum.savings ?? 0).toFixed(6));
    const naiveTotalCost = Number((aggregate._sum.naiveCost ?? 0).toFixed(6));
    const avgCostPerRequest =
      totalRequests > 0 ? Number((aggregate._avg.cost ?? 0).toFixed(8)) : 0;
    const avgLatencyMs = totalRequests > 0 ? Math.round(aggregate._avg.latencyMs ?? 0) : 0;
    const avgSavingsPercent =
      totalRequests > 0 && naiveTotalCost > 0
        ? Number(((totalSavings / naiveTotalCost) * 100).toFixed(2))
        : 0;

    const exactCacheHits = exactCacheAgg._count.id;
    const semanticCacheHits = semanticCacheAgg._count.id;
    const cachedRequests = exactCacheHits + semanticCacheHits;
    const cacheHitRate =
      totalRequests > 0 ? Number(((cachedRequests / totalRequests) * 100).toFixed(2)) : 0;
    const semanticCacheHitRate =
      totalRequests > 0 ? Number(((semanticCacheHits / totalRequests) * 100).toFixed(2)) : 0;
    const errorRate =
      totalRequests > 0 ? Number(((errorCount / totalRequests) * 100).toFixed(2)) : 0;

    const exactSavings = Number((exactCacheAgg._sum.savings ?? 0).toFixed(6));
    const semanticSavings = Number((semanticCacheAgg._sum.savings ?? 0).toFixed(6));
    const explicitRoutingSavings = Number((routingSavingsAgg._sum.savings ?? 0).toFixed(6));
    const explicitPromptSavings = Number((promptSavingsAgg._sum.savings ?? 0).toFixed(6));

    // Legacy rows before savingsSource was populated fall back to routing remainder without double-counting
    const accountedNonCache = explicitRoutingSavings + explicitPromptSavings;
    const nonCacheRemainder = Math.max(
      0,
      Number((totalSavings - exactSavings - semanticSavings - accountedNonCache).toFixed(6)),
    );

    const modelDistribution: ModelDistribution = {};
    const modelPerformance = modelGroups.map((g) => {
      modelDistribution[g.model] = (modelDistribution[g.model] ?? 0) + g._count.id;
      const reqCount = g._count.id;
      const cost = Number((g._sum.cost ?? 0).toFixed(6));
      return {
        model: g.model,
        provider: g.provider,
        requests: reqCount,
        tokensInput: g._sum.tokensInput ?? 0,
        tokensOutput: g._sum.tokensOutput ?? 0,
        avgLatencyMs: Math.round(g._avg.latencyMs ?? 0),
        totalCost: cost,
        costPerRequest: reqCount > 0 ? Number((cost / reqCount).toFixed(8)) : 0,
      };
    });

    const successCountByProvider = new Map<string, number>();
    for (const s of providerSuccessGroups) {
      successCountByProvider.set(s.provider, s._count.id);
    }

    const providerDistribution: Record<string, number> = {};
    const providerPerformance = providerGroups.map((g) => {
      providerDistribution[g.provider] = g._count.id;
      const total = g._count.id;
      const ok = successCountByProvider.get(g.provider) ?? 0;
      return {
        provider: g.provider,
        requests: total,
        tokens: g._sum.tokensTotal ?? 0,
        cost: Number((g._sum.cost ?? 0).toFixed(6)),
        avgLatencyMs: Math.round(g._avg.latencyMs ?? 0),
        successRate: total > 0 ? Number(((ok / total) * 100).toFixed(2)) : 100,
      };
    });

    const totalTokensUsed = aggregate._sum.tokensTotal ?? 0;

    // Previous period deltas
    const prevRequests = prevAggregate._count.id;
    const prevCost = Number((prevAggregate._sum.cost ?? 0).toFixed(6));
    const prevSavings = Number((prevAggregate._sum.savings ?? 0).toFixed(6));
    const prevTokensUsed = prevAggregate._sum.tokensTotal ?? 0;
    const prevAvgLatencyMs = prevRequests > 0 ? Math.round(prevAggregate._avg.latencyMs ?? 0) : 0;
    const prevCacheHitRate =
      prevRequests > 0 ? Number(((prevCachedCount / prevRequests) * 100).toFixed(2)) : 0;

    return {
      totalRequests,
      totalCost,
      avgCostPerRequest,
      totalSavings,
      avgSavingsPercent,
      naiveTotalCost,
      cachedRequests,
      exactCacheHits,
      semanticCacheHits,
      cacheHitRate,
      semanticCacheHitRate,
      totalTokensUsed,
      avgLatencyMs,
      errorCount,
      errorRate,
      modelDistribution,
      providerDistribution,
      savingsBreakdown: {
        exactCache: exactSavings,
        semanticCache: semanticSavings,
        routing: Number((explicitRoutingSavings + nonCacheRemainder).toFixed(6)),
        promptOptimization: explicitPromptSavings,
      },
      providerPerformance,
      modelPerformance,
      periodComparison: {
        previousRequests: prevRequests,
        previousCost: prevCost,
        previousSavings: prevSavings,
        previousCacheHitRate: prevCacheHitRate,
        previousTokensUsed: prevTokensUsed,
        previousAvgLatencyMs: prevAvgLatencyMs,
        requestsChangePct: calcPctDelta(totalRequests, prevRequests),
        costChangePct: calcPctDelta(totalCost, prevCost),
        savingsChangePct: calcPctDelta(totalSavings, prevSavings),
        cacheHitRateChangePct: Number((cacheHitRate - prevCacheHitRate).toFixed(2)),
        tokensChangePct: calcPctDelta(totalTokensUsed, prevTokensUsed),
        latencyChangePct: calcPctDelta(avgLatencyMs, prevAvgLatencyMs),
      },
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

  async getDailyVolume(
    days = 30,
    userId?: string,
    extra?: { provider?: string; model?: string; since?: Date; until?: Date },
  ) {
    const until = extra?.until ?? new Date();
    const since = extra?.since ?? new Date(until.getTime() - days * 86_400_000);

    const rows = await prisma.$queryRaw<
      Array<{
        day: Date;
        requests: bigint;
        cost: number;
        naive_cost: number;
        savings: number;
        tokens: bigint;
      }>
    >`
      SELECT
        DATE_TRUNC('day', created_at) AS day,
        COUNT(*)::bigint AS requests,
        COALESCE(SUM(cost), 0)::float8 AS cost,
        COALESCE(SUM(naive_cost), 0)::float8 AS naive_cost,
        COALESCE(SUM(savings), 0)::float8 AS savings,
        COALESCE(SUM(tokens_total), 0)::bigint AS tokens
      FROM requests
      WHERE created_at >= ${since}
        AND created_at <= ${until}
        ${userId ? Prisma.sql`AND user_id = ${userId}` : Prisma.empty}
        ${extra?.provider ? Prisma.sql`AND provider = ${extra.provider}` : Prisma.empty}
        ${extra?.model ? Prisma.sql`AND model = ${extra.model}` : Prisma.empty}
      GROUP BY DATE_TRUNC('day', created_at)
      ORDER BY day ASC
    `;

    return rows.map((r) => ({
      date: new Date(r.day).toISOString().split('T')[0]!,
      requests: Number(r.requests),
      cost: Number(r.cost.toFixed(6)),
      naiveCost: Number(r.naive_cost.toFixed(6)),
      savings: Number(r.savings.toFixed(6)),
      tokens: Number(r.tokens),
    }));
  }
}

export const analyticsService = new AnalyticsService();

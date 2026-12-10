/**
 * Request Service — Persistence, Explorer Filtering & Detail Retrieval
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import { logger } from '../utils/logger';
import type { OptimizerResult } from '../types/request.types';

interface SaveRequestParams {
  userId: string;
  apiKeyId?: string;
  prompt: string;
  systemPrompt?: string;
  optimizedPrompt: string;
  priority: string;
  result: OptimizerResult;
}

interface SaveFailureParams {
  userId: string;
  apiKeyId?: string;
  prompt: string;
  systemPrompt?: string;
  priority: string;
  status: 'error' | 'blocked';
  errorMessage: string;
  model?: string;
  provider?: string;
  latencyMs: number;
}

export interface RequestSearchFilters {
  userId: string;
  page?: number;
  limit?: number;
  sortBy?: 'createdAt' | 'cost' | 'latencyMs' | 'tokensTotal';
  sortOrder?: 'asc' | 'desc';
  provider?: string;
  model?: string;
  status?: string;
  cached?: boolean;
  cacheType?: string;
  minCost?: number;
  maxCost?: number;
  startDate?: Date;
  endDate?: Date;
  search?: string;
}

export class RequestService {
  async save(params: SaveRequestParams): Promise<string | null> {
    const { userId, apiKeyId, prompt, systemPrompt, optimizedPrompt, priority, result } = params;

    try {
      const created = await prisma.request.create({
        data: {
          userId,
          apiKeyId: apiKeyId ?? null,
          prompt,
          systemPrompt: systemPrompt ?? null,
          optimizedPrompt,
          priority,
          model: result.modelUsed,
          requestedModel: result.requestedModel ?? null,
          provider: result.provider,
          requestedProvider: result.requestedProvider ?? null,
          status: 'success',
          tokensInput: result.tokensInput,
          tokensOutput: result.tokensOutput,
          tokensTotal: result.tokensTotal,
          inputCost: result.inputCost,
          outputCost: result.outputCost,
          cost: result.actualCost,
          estimatedCost: result.estimatedCost,
          naiveCost: result.naiveCost,
          savings: result.savings,
          savingsSource: result.savingsSource,
          pricingVersion: result.pricingVersion,
          cached: result.cached,
          cacheType: result.cacheType,
          similarityScore: result.similarityScore ?? null,
          routingStrategy: result.routingStrategy,
          routingDecision: result.routingDecision as unknown as Prisma.InputJsonValue,
          retryCount: result.retryCount,
          fallbackUsed: result.fallbackUsed,
          providerLatencyMs: result.providerLatencyMs ?? null,
          latencyMs: result.latencyMs,
        },
        select: { id: true },
      });

      if (apiKeyId) {
        void prisma.apiKey
          .update({
            where: { id: apiKeyId },
            data: {
              requestCount: { increment: 1 },
              totalSpendUsd: { increment: result.actualCost },
            },
          })
          .catch(() => {});
      }

      return created.id;
    } catch (err) {
      logger.error({ err, userId }, 'Failed to save request to database');
      return null;
    }
  }

  async saveFailure(params: SaveFailureParams): Promise<string | null> {
    try {
      const created = await prisma.request.create({
        data: {
          userId: params.userId,
          apiKeyId: params.apiKeyId ?? null,
          prompt: params.prompt,
          systemPrompt: params.systemPrompt ?? null,
          optimizedPrompt: params.prompt,
          priority: params.priority,
          model: params.model ?? 'none',
          provider: params.provider ?? 'none',
          status: params.status,
          errorMessage: params.errorMessage,
          tokensInput: 0,
          tokensOutput: 0,
          tokensTotal: 0,
          inputCost: 0,
          outputCost: 0,
          cost: 0,
          estimatedCost: 0,
          naiveCost: 0,
          savings: 0,
          cached: false,
          latencyMs: params.latencyMs,
        },
        select: { id: true },
      });
      return created.id;
    } catch (err) {
      logger.error({ err }, 'Failed to save failed request');
      return null;
    }
  }

  private buildWhereClause(filters: RequestSearchFilters): Prisma.RequestWhereInput {
    const where: Prisma.RequestWhereInput = {
      userId: filters.userId,
    };

    if (filters.provider) where.provider = filters.provider;
    if (filters.model) where.model = filters.model;
    if (filters.status) where.status = filters.status;
    if (typeof filters.cached === 'boolean') where.cached = filters.cached;
    if (filters.cacheType) where.cacheType = filters.cacheType;

    if (typeof filters.minCost === 'number' || typeof filters.maxCost === 'number') {
      where.cost = {
        ...(typeof filters.minCost === 'number' ? { gte: filters.minCost } : {}),
        ...(typeof filters.maxCost === 'number' ? { lte: filters.maxCost } : {}),
      };
    }

    if (filters.startDate || filters.endDate) {
      where.createdAt = {
        ...(filters.startDate ? { gte: filters.startDate } : {}),
        ...(filters.endDate ? { lte: filters.endDate } : {}),
      };
    }

    if (filters.search && filters.search.trim().length > 0) {
      const term = filters.search.trim();
      where.OR = [
        { id: { contains: term, mode: 'insensitive' } },
        { prompt: { contains: term, mode: 'insensitive' } },
        { model: { contains: term, mode: 'insensitive' } },
        { provider: { contains: term, mode: 'insensitive' } },
      ];
    }

    return where;
  }

  async searchRequests(filters: RequestSearchFilters) {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const sortBy = filters.sortBy ?? 'createdAt';
    const sortOrder = filters.sortOrder ?? 'desc';

    const where = this.buildWhereClause(filters);

    const [total, items] = await Promise.all([
      prisma.request.count({ where }),
      prisma.request.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          userId: true,
          model: true,
          provider: true,
          status: true,
          tokensInput: true,
          tokensOutput: true,
          tokensTotal: true,
          cost: true,
          savings: true,
          cached: true,
          cacheType: true,
          latencyMs: true,
          fallbackUsed: true,
          routingStrategy: true,
          prompt: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      items: items.map((item) => ({
        ...item,
        promptPreview: item.prompt.length > 100 ? `${item.prompt.slice(0, 100)}...` : item.prompt,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getById(id: string, userId: string, isAdmin = false) {
    return prisma.request.findFirst({
      where: isAdmin ? { id } : { id, userId },
      include: {
        user: { select: { id: true, email: true, name: true } },
        apiKey: { select: { id: true, name: true, keyPrefix: true } },
      },
    });
  }

  async getByUser(userId: string, limit = 20) {
    return prisma.request.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        model: true,
        provider: true,
        status: true,
        tokensInput: true,
        tokensOutput: true,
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

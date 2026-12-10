/**
 * Optimizer Configuration Service
 *
 * Persists runtime cache, semantic threshold, routing strategy, and provider
 * disable toggles in PostgreSQL with safe fallback defaults from env.
 */
import { prisma } from '../config/db';
import { env } from '../config/env';
import type { ProviderName, RoutingStrategy } from '../types/request.types';

export interface RuntimeOptimizerConfig {
  exactCacheEnabled: boolean;
  semanticCacheEnabled: boolean;
  cacheTtlSeconds: number;
  semanticTtlSeconds: number;
  similarityThreshold: number;
  defaultStrategy: RoutingStrategy;
  disabledProviders: ProviderName[];
  updatedAt?: Date;
}

export class ConfigService {
  private getDefaultConfig(): RuntimeOptimizerConfig {
    return {
      exactCacheEnabled: true,
      semanticCacheEnabled: env.SEMANTIC_CACHE_ENABLED,
      cacheTtlSeconds: env.CACHE_TTL,
      semanticTtlSeconds: env.SEMANTIC_CACHE_TTL,
      similarityThreshold: env.SEMANTIC_CACHE_THRESHOLD,
      defaultStrategy: 'balanced',
      disabledProviders: [],
    };
  }

  async getConfig(): Promise<RuntimeOptimizerConfig> {
    try {
      const row = await prisma.optimizerConfig.findUnique({ where: { id: 'default' } });
      if (!row) {
        return this.getDefaultConfig();
      }
      return {
        exactCacheEnabled: row.exactCacheEnabled,
        semanticCacheEnabled: row.semanticCacheEnabled,
        cacheTtlSeconds: row.cacheTtlSeconds,
        semanticTtlSeconds: row.semanticTtlSeconds,
        similarityThreshold: row.similarityThreshold,
        defaultStrategy: (row.defaultStrategy as RoutingStrategy) || 'balanced',
        disabledProviders: (row.disabledProviders as ProviderName[]) ?? [],
        updatedAt: row.updatedAt,
      };
    } catch {
      return this.getDefaultConfig();
    }
  }

  async updateConfig(
    patch: Partial<Omit<RuntimeOptimizerConfig, 'updatedAt'>>,
  ): Promise<RuntimeOptimizerConfig> {
    const current = await this.getConfig();
    const next: RuntimeOptimizerConfig = {
      exactCacheEnabled: patch.exactCacheEnabled ?? current.exactCacheEnabled,
      semanticCacheEnabled: patch.semanticCacheEnabled ?? current.semanticCacheEnabled,
      cacheTtlSeconds: patch.cacheTtlSeconds ?? current.cacheTtlSeconds,
      semanticTtlSeconds: patch.semanticTtlSeconds ?? current.semanticTtlSeconds,
      similarityThreshold: patch.similarityThreshold ?? current.similarityThreshold,
      defaultStrategy: patch.defaultStrategy ?? current.defaultStrategy,
      disabledProviders: patch.disabledProviders ?? current.disabledProviders,
    };

    const saved = await prisma.optimizerConfig.upsert({
      where: { id: 'default' },
      update: next,
      create: { id: 'default', ...next },
    });

    return {
      exactCacheEnabled: saved.exactCacheEnabled,
      semanticCacheEnabled: saved.semanticCacheEnabled,
      cacheTtlSeconds: saved.cacheTtlSeconds,
      semanticTtlSeconds: saved.semanticTtlSeconds,
      similarityThreshold: saved.similarityThreshold,
      defaultStrategy: saved.defaultStrategy as RoutingStrategy,
      disabledProviders: saved.disabledProviders as ProviderName[],
      updatedAt: saved.updatedAt,
    };
  }
}

export const configService = new ConfigService();

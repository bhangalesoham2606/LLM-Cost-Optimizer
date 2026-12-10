/**
 * Semantic Cache Service
 *
 * Tenant-isolated semantic similarity cache backed by embeddings and PostgreSQL.
 * Supports user isolation, TTL expiration, configurable similarity thresholds,
 * and management inspection/invalidation APIs.
 */
import { prisma } from '../config/db';
import { generateEmbedding } from '../utils/embeddings';
import { findMostSimilar } from '../utils/cosine';
import { hashPrompt } from '../utils/hash';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import type { ProviderName, SemanticCacheEntry } from '../types/request.types';

interface SemanticCacheStoreParams {
  userId: string;
  prompt: string;
  embedding: number[];
  response: string;
  model: string;
  provider?: ProviderName;
  priority?: string;
  tokensTotal: number;
  ttlSeconds?: number;
  enabled?: boolean;
}

interface SemanticCacheLookupOptions {
  userId: string;
  priority?: string;
  provider?: ProviderName;
  threshold?: number;
  enabled?: boolean;
}

interface SemanticCacheLookupResult {
  hit: boolean;
  entry?: SemanticCacheEntry;
  embedding: number[];
  similarityScore?: number;
}

class SemanticCacheService {
  private readonly defaultThreshold: number;
  private readonly defaultEnabled: boolean;
  private readonly defaultTtlSeconds: number;

  constructor() {
    this.defaultThreshold = env.SEMANTIC_CACHE_THRESHOLD;
    this.defaultEnabled = env.SEMANTIC_CACHE_ENABLED;
    this.defaultTtlSeconds = env.SEMANTIC_CACHE_TTL;
  }

  async lookup(
    prompt: string,
    options?: SemanticCacheLookupOptions,
  ): Promise<SemanticCacheLookupResult> {
    const enabled = options?.enabled ?? this.defaultEnabled;
    const threshold = options?.threshold ?? this.defaultThreshold;

    if (!enabled) {
      return { hit: false, embedding: [] };
    }

    let embedding: number[];
    try {
      const result = await generateEmbedding(prompt);
      embedding = result.embedding;
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: embedding generation failed — skipping');
      return { hit: false, embedding: [] };
    }

    const now = new Date();
    let storedEntries: { id: string; embedding: string }[];
    try {
      storedEntries = await prisma.semanticCache.findMany({
        where: {
          ...(options?.userId ? { userId: options.userId } : {}),
          ...(options?.priority ? { priority: options.priority } : {}),
          ...(options?.provider ? { provider: options.provider } : {}),
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: { id: true, embedding: true },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: DB read failed — skipping');
      return { hit: false, embedding };
    }

    if (storedEntries.length === 0) {
      return { hit: false, embedding };
    }

    const candidates: { id: string; embedding: number[] }[] = [];
    for (const entry of storedEntries) {
      try {
        const parsed = JSON.parse(entry.embedding) as number[];
        if (Array.isArray(parsed) && parsed.length === embedding.length) {
          candidates.push({ id: entry.id, embedding: parsed });
        }
      } catch {
        // Skip corrupt entries
      }
    }

    if (candidates.length === 0) {
      return { hit: false, embedding };
    }

    const match = findMostSimilar(embedding, candidates, threshold);

    if (!match) {
      return { hit: false, embedding };
    }

    try {
      const entry = await prisma.semanticCache.update({
        where: { id: match.id },
        data: { hitCount: { increment: 1 } },
        select: {
          id: true,
          prompt: true,
          response: true,
          model: true,
          provider: true,
          tokensTotal: true,
        },
      });

      logger.info(
        { similarity: match.similarity.toFixed(4), threshold, entryId: match.id },
        'Semantic cache HIT',
      );

      return {
        hit: true,
        embedding,
        similarityScore: match.similarity,
        entry: {
          id: entry.id,
          prompt: entry.prompt,
          response: entry.response,
          model: entry.model,
          provider: entry.provider,
          tokensTotal: entry.tokensTotal,
          similarity: match.similarity,
        },
      };
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: failed to update hit count');
      return { hit: false, embedding };
    }
  }

  async store(params: SemanticCacheStoreParams): Promise<void> {
    const enabled = params.enabled ?? this.defaultEnabled;
    if (!enabled || params.embedding.length === 0) return;

    const ttlSeconds = params.ttlSeconds ?? this.defaultTtlSeconds;
    const expiresAt = ttlSeconds > 0 ? new Date(Date.now() + ttlSeconds * 1000) : null;
    const scopeKey = `${params.userId}:${params.priority ?? 'medium'}:${params.model}`;
    const promptHash = hashPrompt(params.prompt, scopeKey);

    try {
      await prisma.semanticCache.upsert({
        where: { promptHash },
        update: {
          response: params.response,
          tokensTotal: params.tokensTotal,
          expiresAt,
        },
        create: {
          userId: params.userId,
          promptHash,
          prompt: params.prompt,
          embedding: JSON.stringify(params.embedding),
          response: params.response,
          model: params.model,
          provider: params.provider,
          priority: params.priority ?? 'medium',
          tokensTotal: params.tokensTotal,
          expiresAt,
        },
      });
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: store failed — non-critical');
    }
  }

  async listEntries(userId: string, limit = 100) {
    const now = new Date();
    const rows = await prisma.semanticCache.findMany({
      where: {
        userId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        prompt: true,
        model: true,
        provider: true,
        priority: true,
        hitCount: true,
        tokensTotal: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    return rows.map((r) => ({
      id: r.id,
      cacheType: 'semantic' as const,
      promptPreview: r.prompt.length > 120 ? `${r.prompt.slice(0, 120)}...` : r.prompt,
      model: r.model,
      provider: r.provider ?? 'unknown',
      hitCount: r.hitCount,
      tokensTotal: r.tokensTotal,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    }));
  }

  async deleteEntry(id: string, userId: string): Promise<boolean> {
    const result = await prisma.semanticCache.deleteMany({
      where: { id, userId },
    });
    return result.count > 0;
  }

  async clearEntries(userId: string): Promise<number> {
    const result = await prisma.semanticCache.deleteMany({
      where: { userId },
    });
    return result.count;
  }

  async getStats(userId?: string): Promise<{ totalEntries: number; totalHits: number }> {
    try {
      const where = userId ? { userId } : undefined;
      const [totalEntries, hitStats] = await Promise.all([
        prisma.semanticCache.count({ where }),
        prisma.semanticCache.aggregate({ where, _sum: { hitCount: true } }),
      ]);

      return {
        totalEntries,
        totalHits: hitStats._sum.hitCount ?? 0,
      };
    } catch {
      return { totalEntries: 0, totalHits: 0 };
    }
  }
}

export const semanticCacheService = new SemanticCacheService();

/**
 * Semantic Cache Service
 *
 * Upgrades caching from exact match → semantic similarity using embeddings.
 *
 * Architecture:
 * - Embeddings are generated via OpenAI's text-embedding-3-small model
 * - Stored as JSON-serialized float arrays in PostgreSQL (no pgvector required)
 * - Cosine similarity computed in-application via findMostSimilar()
 * - Completely decoupled from Redis (separate concern, separate service)
 * - Optional: if embedding generation fails, system falls through to provider call
 *
 * Flow:
 *   1. Generate embedding for incoming prompt
 *   2. Load all stored embeddings from DB (with pagination at scale)
 *   3. Find most similar via cosine similarity
 *   4. If similarity > threshold → return cached response
 *   5. On cache miss → caller stores result here after LLM call
 */
import { prisma } from '../config/db';
import { generateEmbedding } from '../utils/embeddings';
import { findMostSimilar } from '../utils/cosine';
import { hashPrompt } from '../utils/hash';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import type { SemanticCacheEntry } from '../types/request.types';

interface SemanticCacheStoreParams {
  prompt: string;
  embedding: number[];
  response: string;
  model: string;
  tokensTotal: number;
}

interface SemanticCacheLookupResult {
  hit: boolean;
  entry?: SemanticCacheEntry;
  embedding: number[];       // Always returned — reused when storing on miss
  similarityScore?: number;
}

class SemanticCacheService {
  private readonly threshold: number;
  private readonly enabled: boolean;

  constructor() {
    this.threshold = env.SEMANTIC_CACHE_THRESHOLD;
    this.enabled = env.SEMANTIC_CACHE_ENABLED;
  }

  /**
   * Looks up a semantically similar prompt in the cache.
   *
   * Returns the embedding regardless of hit/miss so it can be reused
   * when storing a new entry, avoiding a duplicate API call.
   */
  async lookup(prompt: string): Promise<SemanticCacheLookupResult> {
    if (!this.enabled) {
      return { hit: false, embedding: [] };
    }

    // Step 1: Generate embedding for the incoming prompt
    let embedding: number[];
    try {
      const result = await generateEmbedding(prompt);
      embedding = result.embedding;
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: embedding generation failed — skipping');
      return { hit: false, embedding: [] };
    }

    // Step 2: Load all stored embeddings from DB
    // At scale (>10k entries), this should be replaced with pgvector ANN search
    let storedEntries: { id: string; embedding: string; prompt: string }[];
    try {
      storedEntries = await prisma.semanticCache.findMany({
        select: { id: true, embedding: true, prompt: true },
      });
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: DB read failed — skipping');
      return { hit: false, embedding };
    }

    if (storedEntries.length === 0) {
      return { hit: false, embedding };
    }

    // Step 3: Parse stored embeddings and find most similar
    const candidates = storedEntries.map((entry) => ({
      id: entry.id,
      embedding: JSON.parse(entry.embedding) as number[],
    }));

    const match = findMostSimilar(embedding, candidates, this.threshold);

    if (!match) {
      logger.debug(
        { candidatesChecked: candidates.length, threshold: this.threshold },
        'Semantic cache: no match above threshold',
      );
      return { hit: false, embedding };
    }

    // Step 4: Fetch the full entry and increment hit counter
    try {
      const entry = await prisma.semanticCache.update({
        where: { id: match.id },
        data: { hitCount: { increment: 1 } },
        select: {
          id: true,
          prompt: true,
          response: true,
          model: true,
          tokensTotal: true,
        },
      });

      logger.info(
        { similarity: match.similarity.toFixed(4), threshold: this.threshold, entryId: match.id },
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
          tokensTotal: entry.tokensTotal,
          similarity: match.similarity,
        },
      };
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: failed to update hit count');
      return { hit: false, embedding };
    }
  }

  /**
   * Stores a new prompt + response + embedding in the semantic cache.
   * Uses upsert to handle duplicate prompts gracefully.
   */
  async store(params: SemanticCacheStoreParams): Promise<void> {
    if (!this.enabled || params.embedding.length === 0) return;

    const promptHash = hashPrompt(params.prompt, params.model);

    try {
      await prisma.semanticCache.upsert({
        where: { promptHash },
        update: {
          response: params.response,
          tokensTotal: params.tokensTotal,
        },
        create: {
          promptHash,
          prompt: params.prompt,
          embedding: JSON.stringify(params.embedding),
          response: params.response,
          model: params.model,
          tokensTotal: params.tokensTotal,
        },
      });

      logger.debug(
        { model: params.model, dimensions: params.embedding.length },
        'Semantic cache: entry stored',
      );
    } catch (err) {
      logger.warn({ err }, 'Semantic cache: store failed — non-critical');
    }
  }

  /**
   * Returns semantic cache statistics for the analytics endpoint.
   */
  async getStats(): Promise<{ totalEntries: number; totalHits: number }> {
    try {
      const [totalEntries, hitStats] = await Promise.all([
        prisma.semanticCache.count(),
        prisma.semanticCache.aggregate({ _sum: { hitCount: true } }),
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

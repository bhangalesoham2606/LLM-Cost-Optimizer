/**
 * OpenAI Embeddings Utility
 *
 * Generates semantic embeddings for prompts.
 * Used by the semantic cache service for similarity lookup.
 */
import OpenAI from 'openai';
import { env } from '../config/env';
import { logger } from './logger';
import type { EmbeddingResult } from '../types/request.types';

const client = new OpenAI({ apiKey: env.OPENAI_API_KEY || 'disabled' });

/**
 * Generates an embedding vector for a given text.
 * Uses the model specified in env.EMBEDDING_MODEL (default: text-embedding-3-small).
 *
 * text-embedding-3-small produces 1536-dimensional vectors at low cost.
 * (~$0.00002 per 1K tokens — negligible for caching overhead)
 *
 * @param text - The text to embed
 * @returns Embedding vector and metadata
 */
export async function generateEmbedding(text: string): Promise<EmbeddingResult> {
  if (!env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not configured — skipping embedding generation');
  }

  const response = await client.embeddings.create(
    {
      model: env.EMBEDDING_MODEL,
      input: text.trim(),
      encoding_format: 'float',
    },
    { signal: AbortSignal.timeout(10_000) },
  );

  const data = response.data[0];
  if (!data) {
    throw new Error('OpenAI embeddings API returned no data');
  }

  logger.debug(
    {
      model: env.EMBEDDING_MODEL,
      dimensions: data.embedding.length,
      tokensUsed: response.usage.total_tokens,
    },
    'Embedding generated',
  );

  return {
    embedding: data.embedding,
    model: env.EMBEDDING_MODEL,
    tokensUsed: response.usage.total_tokens,
  };
}

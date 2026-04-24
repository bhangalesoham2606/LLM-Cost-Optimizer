/**
 * Cosine similarity utility.
 *
 * Used for semantic cache lookups — computes the angular similarity
 * between two embedding vectors. Returns a value between -1 and 1,
 * where 1 = identical semantic meaning.
 */

/**
 * Computes cosine similarity between two equal-length numeric vectors.
 *
 * @param a - First embedding vector
 * @param b - Second embedding vector
 * @returns Similarity score between -1 (opposite) and 1 (identical)
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(
      `Vector dimension mismatch: ${a.length} vs ${b.length}`,
    );
  }

  let dotProduct = 0;
  let magnitudeA = 0;
  let magnitudeB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i]! * b[i]!;
    magnitudeA += a[i]! * a[i]!;
    magnitudeB += b[i]! * b[i]!;
  }

  const magnitude = Math.sqrt(magnitudeA) * Math.sqrt(magnitudeB);

  if (magnitude === 0) return 0;

  return dotProduct / magnitude;
}

/**
 * Returns the index and similarity score of the most similar vector
 * from a list of candidates.
 *
 * @param query - The embedding to search for
 * @param candidates - Array of candidate embeddings to compare against
 * @param threshold - Minimum similarity required to be considered a match
 */
export function findMostSimilar(
  query: number[],
  candidates: { id: string; embedding: number[] }[],
  threshold: number,
): { id: string; similarity: number } | null {
  let bestId: string | null = null;
  let bestSimilarity = -Infinity;

  for (const candidate of candidates) {
    const similarity = cosineSimilarity(query, candidate.embedding);
    if (similarity > bestSimilarity) {
      bestSimilarity = similarity;
      bestId = candidate.id;
    }
  }

  if (bestId === null || bestSimilarity < threshold) {
    return null;
  }

  return { id: bestId, similarity: bestSimilarity };
}

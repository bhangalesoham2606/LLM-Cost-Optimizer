/**
 * Prompt hashing utility for cache key generation.
 * Uses SHA-256 for consistent, collision-resistant keys.
 */
import crypto from 'crypto';

/**
 * Generates a SHA-256 hash of a prompt string.
 * The hash serves as the Redis cache key.
 *
 * @param prompt - The (optimized) prompt text
 * @param model - The selected model (cache is model-specific)
 * @returns Hex-encoded SHA-256 hash
 */
export function hashPrompt(prompt: string, model: string): string {
  return crypto
    .createHash('sha256')
    .update(`${model}::${prompt.trim()}`)
    .digest('hex');
}

/**
 * Generates a random hex string for API key generation.
 */
export function generateSecureToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Generates a deterministic SHA-256 hash for an API key before storage/lookup.
 */
export function hashApiKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey.trim()).digest('hex');
}

/**
 * Returns a non-sensitive key prefix for display (e.g. llmopt_a572...1a38).
 */
export function getApiKeyPrefix(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 16) return trimmed.slice(0, 6) + '...';
  return `${trimmed.slice(0, 11)}...${trimmed.slice(-4)}`;
}

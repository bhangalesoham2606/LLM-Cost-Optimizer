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

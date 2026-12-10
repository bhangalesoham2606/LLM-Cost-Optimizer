/**
 * Abstract base provider interface & shared retry classification helpers.
 * All LLM providers must implement this contract.
 */
import type { ProviderRequest, ProviderResponse } from '../types/request.types';

/**
 * Classifies whether an upstream HTTP/SDK error is a non-retryable client error
 * (4xx excluding 408 Request Timeout and 429 Rate Limit).
 */
export function isNonRetryableProviderError(err: unknown): boolean {
  const status = (err as { status?: number; statusCode?: number })?.status
    ?? (err as { status?: number; statusCode?: number })?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export abstract class BaseProvider {
  abstract readonly name: string;

  /**
   * Send a prompt to the LLM and return a normalized response.
   */
  abstract call(request: ProviderRequest): Promise<ProviderResponse>;

  /**
   * Returns supported model names for this provider.
   */
  abstract getSupportedModels(): string[];
}

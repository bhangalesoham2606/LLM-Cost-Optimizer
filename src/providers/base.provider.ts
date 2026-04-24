/**
 * Abstract base provider interface.
 * All LLM providers must implement this contract.
 */
import type { ProviderRequest, ProviderResponse } from '../types/request.types';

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

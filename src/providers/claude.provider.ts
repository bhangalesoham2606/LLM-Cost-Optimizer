/**
 * Anthropic Claude provider implementation.
 * Wraps the Anthropic SDK and normalizes its response to match our interface.
 */
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { BaseProvider } from './base.provider';
import type { ProviderRequest, ProviderResponse } from '../types/request.types';

const CLAUDE_MODELS = [
  'claude-haiku-3-5-latest',
  'claude-sonnet-4-5',
  'claude-opus-4-5',
] as const;

export type ClaudeModel = (typeof CLAUDE_MODELS)[number];

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 30_000; // 30 second hard timeout per attempt

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ClaudeProvider extends BaseProvider {
  readonly name = 'claude';
  private client: Anthropic;

  constructor() {
    super();
    if (!env.ANTHROPIC_API_KEY) {
      throw new Error(
        'ANTHROPIC_API_KEY is required to use the Claude provider',
      );
    }
    this.client = new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
    });
  }

  getSupportedModels(): string[] {
    return [...CLAUDE_MODELS];
  }

  async call(request: ProviderRequest): Promise<ProviderResponse> {
    const { prompt, model, maxTokens = 1024 } = request;

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`)),
        REQUEST_TIMEOUT_MS,
      );

      try {
        logger.debug(
          { provider: this.name, model, attempt },
          'Calling Anthropic API',
        );

        const message = await this.client.messages.create(
          {
            model,
            max_tokens: maxTokens,
            messages: [{ role: 'user', content: prompt }],
          },
          { signal: controller.signal },
        );

        clearTimeout(timeout);
        const contentBlock = message.content[0];
        if (!contentBlock || contentBlock.type !== 'text') {
          throw new Error('Anthropic returned an empty or non-text response');
        }

        return {
          content: contentBlock.text,
          tokensInput: message.usage.input_tokens,
          tokensOutput: message.usage.output_tokens,
          tokensTotal: message.usage.input_tokens + message.usage.output_tokens,
          model: message.model,
        };
      } catch (err) {
        clearTimeout(timeout);
        lastError = err instanceof Error ? err : new Error(String(err));
        const isTimeout = lastError.message.includes('timed out');
        logger.warn(
          { provider: this.name, model, attempt, error: lastError.message, isTimeout },
          isTimeout ? 'Anthropic request timed out' : 'Anthropic API call failed, retrying...',
        );

        if (attempt <= MAX_RETRIES) {
          await sleep(RETRY_DELAY_MS * attempt);
        }
      }
    }

    throw new Error(
      `Claude provider failed after ${MAX_RETRIES + 1} attempts: ${lastError?.message}`,
    );
  }
}

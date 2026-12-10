/**
 * Anthropic Claude provider implementation.
 * Wraps the official Anthropic SDK and normalizes its response.
 */
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { BaseProvider, isNonRetryableProviderError } from './base.provider';
import type { ProviderRequest, ProviderResponse } from '../types/request.types';

const CLAUDE_MODELS = [
  'claude-haiku-3-5-latest',
  'claude-sonnet-4-5',
  'claude-opus-4-5',
] as const;

export type ClaudeModel = (typeof CLAUDE_MODELS)[number];

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 30_000;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ClaudeProvider extends BaseProvider {
  readonly name = 'claude';
  private client: Anthropic;

  constructor() {
    super();
    this.client = new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY || 'disabled',
      maxRetries: 0,
    });
  }

  getSupportedModels(): string[] {
    return [...CLAUDE_MODELS];
  }

  async call(request: ProviderRequest): Promise<ProviderResponse> {
    const { prompt, systemPrompt, model, maxTokens = 1024, temperature = 0.7 } = request;

    let lastError: Error | null = null;
    let retries = 0;

    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`)),
        REQUEST_TIMEOUT_MS,
      );
      const attemptStart = Date.now();

      try {
        logger.debug({ provider: this.name, model, attempt }, 'Calling Anthropic API');

        const message = await this.client.messages.create(
          {
            model,
            max_tokens: maxTokens,
            temperature,
            ...(systemPrompt && systemPrompt.trim().length > 0
              ? { system: systemPrompt.trim() }
              : {}),
            messages: [{ role: 'user', content: prompt }],
          },
          { signal: controller.signal },
        );

        clearTimeout(timeout);
        const contentBlock = message.content.find((b) => b.type === 'text');
        if (!contentBlock || contentBlock.type !== 'text') {
          throw new Error('Anthropic returned an empty or non-text response');
        }

        const tokensInput = message.usage.input_tokens;
        const tokensOutput = message.usage.output_tokens;

        return {
          content: contentBlock.text,
          tokensInput,
          tokensOutput,
          tokensTotal: tokensInput + tokensOutput,
          model: message.model,
          retryCount: retries,
          providerLatencyMs: Date.now() - attemptStart,
        };
      } catch (err) {
        clearTimeout(timeout);
        lastError = err instanceof Error ? err : new Error(String(err));
        if (isNonRetryableProviderError(err)) {
          throw lastError;
        }
        const isTimeout = lastError.message.includes('timed out');
        logger.warn(
          { provider: this.name, model, attempt, error: lastError.message, isTimeout },
          isTimeout ? 'Anthropic request timed out' : 'Anthropic API call failed, retrying...',
        );

        if (attempt <= MAX_RETRIES) {
          retries++;
          await sleep(RETRY_DELAY_MS * attempt);
        }
      }
    }

    throw new Error(
      `Claude provider failed after ${MAX_RETRIES + 1} attempts: ${lastError?.message}`,
    );
  }
}

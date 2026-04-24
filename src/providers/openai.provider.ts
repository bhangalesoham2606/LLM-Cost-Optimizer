/**
 * OpenAI provider implementation.
 * Wraps the official OpenAI SDK and normalizes its response.
 */
import OpenAI from 'openai';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { BaseProvider } from './base.provider';
import type { ProviderRequest, ProviderResponse } from '../types/request.types';

const OPENAI_MODELS = [
  'gpt-3.5-turbo',
  'gpt-4o-mini',
  'gpt-4o',
  'gpt-4-turbo',
] as const;

export type OpenAIModel = (typeof OPENAI_MODELS)[number];

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 30_000; // 30 second hard timeout per attempt

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OpenAIProvider extends BaseProvider {
  readonly name = 'openai';
  private client: OpenAI;

  constructor() {
    super();
    this.client = new OpenAI({
      apiKey: env.OPENAI_API_KEY || 'disabled',
      maxRetries: 0, // We handle retries ourselves for better control
    });
  }

  getSupportedModels(): string[] {
    return [...OPENAI_MODELS];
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
          'Calling OpenAI API',
        );

        const completion = await this.client.chat.completions.create(
          {
            model,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: maxTokens,
            temperature: 0.7,
          },
          { signal: controller.signal },
        );

        clearTimeout(timeout);
        const choice = completion.choices[0];
        if (!choice?.message?.content) {
          throw new Error('OpenAI returned an empty response');
        }

        const usage = completion.usage;

        return {
          content: choice.message.content,
          tokensInput: usage?.prompt_tokens ?? 0,
          tokensOutput: usage?.completion_tokens ?? 0,
          tokensTotal: usage?.total_tokens ?? 0,
          model: completion.model,
        };
      } catch (err) {
        clearTimeout(timeout);
        lastError = err instanceof Error ? err : new Error(String(err));
        const isTimeout = lastError.message.includes('timed out');
        logger.warn(
          { provider: this.name, model, attempt, error: lastError.message, isTimeout },
          isTimeout ? 'OpenAI request timed out' : 'OpenAI API call failed, retrying...',
        );

        if (attempt <= MAX_RETRIES) {
          await sleep(RETRY_DELAY_MS * attempt); // Exponential backoff
        }
      }
    }

    throw new Error(
      `OpenAI provider failed after ${MAX_RETRIES + 1} attempts: ${lastError?.message}`,
    );
  }
}

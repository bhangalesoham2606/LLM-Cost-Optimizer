/**
 * OpenRouter provider implementation.
 * Wraps the official OpenAI SDK but points to OpenRouter's URL.
 */
import OpenAI from 'openai';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { BaseProvider } from './base.provider';
import type { ProviderRequest, ProviderResponse } from '../types/request.types';

const OPENROUTER_MODELS = [
  'google/gemini-2.5-flash',
  'anthropic/claude-3-5-sonnet',
  'openai/gpt-4o',
] as const;

export type OpenRouterModel = (typeof OPENROUTER_MODELS)[number];

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 30_000;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OpenRouterProvider extends BaseProvider {
  readonly name = 'openrouter';
  private client: OpenAI;

  constructor() {
    super();
    this.client = new OpenAI({
      baseURL: 'https://openrouter.ai/api/v1',
      apiKey: env.OPENROUTER_API_KEY,
      maxRetries: 0,
      defaultHeaders: {
        'HTTP-Referer': 'http://localhost:3000',
        'X-Title': 'LLM Cost Optimizer',
      },
    });
  }

  getSupportedModels(): string[] {
    return [...OPENROUTER_MODELS];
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
          'Calling OpenRouter API',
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
          throw new Error('OpenRouter returned an empty response');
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
          isTimeout ? 'OpenRouter request timed out' : 'OpenRouter API call failed, retrying...',
        );

        if (attempt <= MAX_RETRIES) {
          await sleep(RETRY_DELAY_MS * attempt);
        }
      }
    }

    throw new Error(
      `OpenRouter provider failed after ${MAX_RETRIES + 1} attempts: ${lastError?.message}`,
    );
  }
}

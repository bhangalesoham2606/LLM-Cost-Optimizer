/**
 * Groq provider implementation.
 * Wraps the official OpenAI SDK pointing to Groq's OpenAI-compatible API.
 */
import OpenAI from 'openai';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { BaseProvider, isNonRetryableProviderError } from './base.provider';
import type { ProviderRequest, ProviderResponse } from '../types/request.types';

const GROQ_MODELS = [
  'llama-3.1-8b-instant',
  'llama-3.3-70b-versatile',
  'mixtral-8x7b-32768',
] as const;

export type GroqModel = (typeof GROQ_MODELS)[number];

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 30_000;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GroqProvider extends BaseProvider {
  readonly name = 'groq';
  private client: OpenAI;

  constructor() {
    super();
    this.client = new OpenAI({
      baseURL: 'https://api.groq.com/openai/v1',
      apiKey: env.GROQ_API_KEY,
      maxRetries: 0,
    });
  }

  getSupportedModels(): string[] {
    return [...GROQ_MODELS];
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
        logger.debug({ provider: this.name, model, attempt }, 'Calling Groq API');

        const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
        if (systemPrompt && systemPrompt.trim().length > 0) {
          messages.push({ role: 'system', content: systemPrompt.trim() });
        }
        messages.push({ role: 'user', content: prompt });

        const completion = await this.client.chat.completions.create(
          {
            model,
            messages,
            max_tokens: maxTokens,
            temperature,
          },
          { signal: controller.signal },
        );

        clearTimeout(timeout);
        const choice = completion.choices[0];
        if (!choice?.message?.content) {
          throw new Error('Groq returned an empty response');
        }

        const usage = completion.usage;
        const tokensInput = usage?.prompt_tokens ?? 0;
        const tokensOutput = usage?.completion_tokens ?? 0;

        return {
          content: choice.message.content,
          tokensInput,
          tokensOutput,
          tokensTotal: usage?.total_tokens ?? (tokensInput + tokensOutput),
          model: completion.model,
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
          isTimeout ? 'Groq request timed out' : 'Groq API call failed, retrying...',
        );

        if (attempt <= MAX_RETRIES) {
          retries++;
          await sleep(RETRY_DELAY_MS * attempt);
        }
      }
    }

    throw new Error(
      `Groq provider failed after ${MAX_RETRIES + 1} attempts: ${lastError?.message}`,
    );
  }
}

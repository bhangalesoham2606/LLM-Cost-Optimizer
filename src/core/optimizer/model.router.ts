/**
 * Model Router
 *
 * Maps models to configured provider adapters, respects circuit breakers and
 * disabled providers, and performs dynamic failover across healthy providers.
 */
import { OpenAIProvider } from '../../providers/openai.provider';
import { ClaudeProvider } from '../../providers/claude.provider';
import { OpenRouterProvider } from '../../providers/openrouter.provider';
import { GroqProvider } from '../../providers/groq.provider';
import { BaseProvider, isNonRetryableProviderError } from '../../providers/base.provider';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { providerHealthService } from './providerHealth.service';
import type { ProviderName, ProviderRequest, ProviderResponse } from '../../types/request.types';

type ProviderRegistry = Map<ProviderName, BaseProvider>;

function buildProviderRegistry(): ProviderRegistry {
  const registry: ProviderRegistry = new Map();

  if (env.OPENAI_API_KEY) {
    try {
      registry.set('openai', new OpenAIProvider());
      logger.info('OpenAI provider registered');
    } catch (err) {
      logger.warn({ err }, 'Failed to initialize OpenAI provider — skipping');
    }
  } else {
    logger.info('OPENAI_API_KEY not set — OpenAI provider disabled');
  }

  if (env.ANTHROPIC_API_KEY) {
    try {
      registry.set('claude', new ClaudeProvider());
      logger.info('Claude provider registered');
    } catch (err) {
      logger.warn({ err }, 'Failed to initialize Claude provider — skipping');
    }
  } else {
    logger.info('ANTHROPIC_API_KEY not set — Claude provider disabled');
  }

  if (env.OPENROUTER_API_KEY) {
    try {
      registry.set('openrouter', new OpenRouterProvider());
      logger.info('OpenRouter provider registered');
    } catch (err) {
      logger.warn({ err }, 'Failed to initialize OpenRouter provider — skipping');
    }
  } else {
    logger.info('OPENROUTER_API_KEY not set — OpenRouter provider disabled');
  }

  if (env.GROQ_API_KEY) {
    try {
      registry.set('groq', new GroqProvider());
      logger.info('Groq provider registered');
    } catch (err) {
      logger.warn({ err }, 'Failed to initialize Groq provider — skipping');
    }
  } else {
    logger.info('GROQ_API_KEY not set — Groq provider disabled');
  }

  return registry;
}

const providerRegistry: ProviderRegistry = buildProviderRegistry();

const MODEL_PROVIDER_MAP: Record<string, ProviderName> = {
  'gpt-3.5-turbo': 'openai',
  'gpt-4o-mini': 'openai',
  'gpt-4o': 'openai',
  'gpt-4-turbo': 'openai',
  'claude-haiku-3-5-latest': 'claude',
  'claude-sonnet-4-5': 'claude',
  'claude-opus-4-5': 'claude',
  'google/gemma-3-12b-it:free': 'openrouter',
  'meta-llama/llama-3.3-70b-instruct:free': 'openrouter',
  'nousresearch/hermes-3-llama-3.1-405b:free': 'openrouter',
  'llama-3.1-8b-instant': 'groq',
  'llama-3.3-70b-versatile': 'groq',
  'mixtral-8x7b-32768': 'groq',
};

export function getDefaultModelForProvider(providerName: ProviderName): string {
  switch (providerName) {
    case 'groq':
      return 'llama-3.1-8b-instant';
    case 'openrouter':
      return 'google/gemma-3-12b-it:free';
    case 'claude':
      return 'claude-haiku-3-5-latest';
    case 'openai':
    default:
      return 'gpt-4o-mini';
  }
}

export function getRegisteredProviders(): ProviderName[] {
  return Array.from(providerRegistry.keys());
}

export function isProviderConfigured(provider: ProviderName): boolean {
  return providerRegistry.has(provider);
}

export function getProviderSupportedModels(provider: ProviderName): string[] {
  return providerRegistry.get(provider)?.getSupportedModels() ?? [];
}

export async function testProviderConnectivity(provider: ProviderName): Promise<{
  provider: ProviderName;
  configured: boolean;
  reachable: boolean;
  latencyMs: number;
  error?: string;
}> {
  const adapter = providerRegistry.get(provider);
  if (!adapter) {
    return {
      provider,
      configured: false,
      reachable: false,
      latencyMs: 0,
      error: 'API key not configured',
    };
  }

  const start = Date.now();
  try {
    await adapter.call({
      prompt: 'Reply with OK',
      model: getDefaultModelForProvider(provider),
      maxTokens: 8,
      temperature: 0,
    });
    const latencyMs = Date.now() - start;
    providerHealthService.recordSuccess(provider, latencyMs);
    return { provider, configured: true, reachable: true, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    providerHealthService.recordFailure(provider, message);
    return { provider, configured: true, reachable: false, latencyMs, error: message };
  }
}

export interface RouteExecutionResult {
  response: ProviderResponse;
  actualProvider: ProviderName;
  fallbackUsed: boolean;
  fallbackReason?: string;
}

export async function routeToProviderWithMeta(
  request: ProviderRequest,
  preferredProvider: ProviderName,
  disabledProviders: ProviderName[] = [],
): Promise<RouteExecutionResult> {
  const resolvedProviderName = MODEL_PROVIDER_MAP[request.model] ?? preferredProvider ?? 'openai';

  const candidates: { providerName: ProviderName; model: string; reason?: string }[] = [];

  // Primary candidate if configured, enabled, and circuit is not open
  const primaryAdapter = providerRegistry.get(resolvedProviderName);
  if (
    primaryAdapter &&
    !disabledProviders.includes(resolvedProviderName) &&
    providerHealthService.isHealthy(resolvedProviderName)
  ) {
    candidates.push({ providerName: resolvedProviderName, model: request.model });
  }

  // Configured fallback provider
  const fallbackName = env.FALLBACK_PROVIDER ?? 'groq';
  if (
    fallbackName !== resolvedProviderName &&
    providerRegistry.has(fallbackName) &&
    !disabledProviders.includes(fallbackName) &&
    providerHealthService.isHealthy(fallbackName)
  ) {
    candidates.push({
      providerName: fallbackName,
      model: getDefaultModelForProvider(fallbackName),
      reason: primaryAdapter
        ? `Primary provider ${resolvedProviderName} failed or circuit open`
        : `Primary provider ${resolvedProviderName} unavailable`,
    });
  }

  // Remaining healthy configured providers as last resort
  for (const name of providerRegistry.keys()) {
    if (
      name !== resolvedProviderName &&
      name !== fallbackName &&
      !disabledProviders.includes(name) &&
      providerHealthService.isHealthy(name)
    ) {
      candidates.push({
        providerName: name,
        model: getDefaultModelForProvider(name),
        reason: `Failover to available provider ${name}`,
      });
    }
  }

  if (candidates.length === 0) {
    throw new Error(
      'No healthy LLM providers are currently available. Check API keys, disabled providers, or circuit breakers.',
    );
  }

  let lastError: Error | null = null;

  for (let idx = 0; idx < candidates.length; idx++) {
    const candidate = candidates[idx]!;
    const adapter = providerRegistry.get(candidate.providerName)!;
    const isFallback = idx > 0 || candidate.providerName !== resolvedProviderName;

    try {
      const callStart = Date.now();
      const response = await adapter.call({
        ...request,
        model: candidate.model,
      });
      const latency = response.providerLatencyMs ?? (Date.now() - callStart);
      providerHealthService.recordSuccess(candidate.providerName, latency);

      return {
        response,
        actualProvider: candidate.providerName,
        fallbackUsed: isFallback,
        fallbackReason: isFallback ? candidate.reason : undefined,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      providerHealthService.recordFailure(candidate.providerName, lastError.message);

      logger.warn(
        {
          provider: candidate.providerName,
          model: candidate.model,
          err: lastError.message,
          nonRetryable: isNonRetryableProviderError(err),
        },
        'Provider attempt failed in router',
      );
    }
  }

  throw lastError ?? new Error('All provider attempts failed');
}

/**
 * Backward-compatible wrapper returning ProviderResponse directly.
 */
export async function routeToProvider(
  prompt: string,
  model: string,
  preferredProvider: ProviderName,
): Promise<ProviderResponse> {
  const { response } = await routeToProviderWithMeta({ prompt, model }, preferredProvider);
  return response;
}

/**
 * Model Router
 *
 * Maps a model name to its provider and dispatches the request.
 * This is the single point where provider selection happens —
 * nothing else in the system knows about specific providers.
 */
import { OpenAIProvider } from '../../providers/openai.provider';
import { ClaudeProvider } from '../../providers/claude.provider';
import { OpenRouterProvider } from '../../providers/openrouter.provider';
import { GroqProvider } from '../../providers/groq.provider';
import { BaseProvider } from '../../providers/base.provider';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { ProviderName, ProviderResponse } from '../../types/request.types';

// ─── Provider Registry ───────────────────────────────────────────────────────

type ProviderRegistry = Map<ProviderName, BaseProvider>;

function buildProviderRegistry(): ProviderRegistry {
  const registry: ProviderRegistry = new Map();

  // OpenAI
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

  // Claude is optional — only register if API key is present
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

  // OpenRouter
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

  // Groq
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

// ─── Model → Provider Mapping ─────────────────────────────────────────────────

const MODEL_PROVIDER_MAP: Record<string, ProviderName> = {
  'gpt-3.5-turbo':           'openai',
  'gpt-4o-mini':             'openai',
  'gpt-4o':                  'openai',
  'gpt-4-turbo':             'openai',
  'claude-haiku-3-5-latest': 'claude',
  'claude-sonnet-4-5':       'claude',
  'claude-opus-4-5':         'claude',
  'google/gemma-3-12b-it:free': 'openrouter',
  'meta-llama/llama-3.3-70b-instruct:free': 'openrouter',
  'nousresearch/hermes-3-llama-3.1-405b:free': 'openrouter',
  'llama-3.1-8b-instant':    'groq',
  'llama-3.3-70b-versatile': 'groq',
  'mixtral-8x7b-32768':      'groq',
};

// ─── Router ──────────────────────────────────────────────────────────────────

/**
 * Routes a prompt to the correct provider based on model name.
 * Falls back to OpenAI if the preferred provider is unavailable.
 */
export async function routeToProvider(
  prompt: string,
  model: string,
  preferredProvider: ProviderName,
): Promise<ProviderResponse> {
  const resolvedProviderName =
    MODEL_PROVIDER_MAP[model] ?? preferredProvider ?? 'openai';

  let provider = providerRegistry.get(resolvedProviderName);

  // Fallback: if selected provider is not available, use fallback or openai
  if (!provider) {
    const fallbackProviderName = env.FALLBACK_PROVIDER ?? 'openai';
    logger.warn(
      { preferredProvider: resolvedProviderName, fallback: fallbackProviderName },
      `Requested provider unavailable — falling back to ${fallbackProviderName}`,
    );

    const fallbackModel = fallbackProviderName === 'groq' ? 'llama-3.1-8b-instant' : 
                          fallbackProviderName === 'openrouter' ? 'google/gemma-3-12b-it:free' : 
                          'gpt-4o-mini';
    provider = providerRegistry.get(fallbackProviderName)!;

    if (!provider) {
       // if even fallback is missing, default to openai
       provider = providerRegistry.get('openai')!;
       return provider.call({ prompt, model: 'gpt-4o-mini' });
    }

    return provider.call({ prompt, model: fallbackModel });
  }

  try {
    logger.debug(
      { provider: resolvedProviderName, model },
      'Routing request to provider',
    );
    return await provider.call({ prompt, model });
  } catch (err) {
    const fallbackProviderName = env.FALLBACK_PROVIDER ?? 'openai';
    
    // Only attempt fallback if the fallback provider is different from the one that just failed
    if (fallbackProviderName !== resolvedProviderName) {
      logger.warn(
        { 
          err: err instanceof Error ? err.message : String(err), 
          failedProvider: resolvedProviderName,
          fallbackProvider: fallbackProviderName 
        }, 
        'Primary provider failed, attempting dynamic failover'
      );
      
      const fallbackProvider = providerRegistry.get(fallbackProviderName);
      if (fallbackProvider) {
        const fallbackModel = fallbackProviderName === 'groq' ? 'llama-3.1-8b-instant' : 
                              fallbackProviderName === 'openrouter' ? 'google/gemma-3-12b-it:free' : 
                              'gpt-4o-mini';
        return await fallbackProvider.call({ prompt, model: fallbackModel });
      }
    }
    throw err; // Re-throw if fallback is also unavailable or same as failed provider
  }
}

/**
 * Returns all currently registered providers.
 */
export function getRegisteredProviders(): ProviderName[] {
  return Array.from(providerRegistry.keys());
}

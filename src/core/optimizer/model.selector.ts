/**
 * Model Selector & Explainable Routing Engine
 *
 * Evaluates candidate models against task complexity, context window,
 * code/reasoning support, provider availability/health, and routing strategy.
 */
import type {
  ModelSelection,
  ModelTier,
  Priority,
  ProviderName,
  RoutingCandidateSummary,
  RoutingExplanation,
  RoutingStrategy,
} from '../../types/request.types';
import { predictCost, resolvePricing } from './cost.predictor';
import { providerHealthService } from './providerHealth.service';

export interface ModelSpec {
  model: string;
  provider: ProviderName;
  tier: ModelTier;
  maxTokens: number;
  supportsCode: boolean;
  supportsReasoning: boolean;
  qualityScore: number; // 1..100
}

export const MODEL_REGISTRY: ModelSpec[] = [
  // OpenAI
  {
    model: 'gpt-3.5-turbo',
    provider: 'openai',
    tier: 'economy',
    maxTokens: 4096,
    supportsCode: false,
    supportsReasoning: false,
    qualityScore: 62,
  },
  {
    model: 'gpt-4o-mini',
    provider: 'openai',
    tier: 'standard',
    maxTokens: 16384,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 82,
  },
  {
    model: 'gpt-4o',
    provider: 'openai',
    tier: 'premium',
    maxTokens: 128000,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 95,
  },
  // Anthropic Claude
  {
    model: 'claude-haiku-3-5-latest',
    provider: 'claude',
    tier: 'economy',
    maxTokens: 8192,
    supportsCode: true,
    supportsReasoning: false,
    qualityScore: 76,
  },
  {
    model: 'claude-sonnet-4-5',
    provider: 'claude',
    tier: 'standard',
    maxTokens: 32768,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 93,
  },
  {
    model: 'claude-opus-4-5',
    provider: 'claude',
    tier: 'premium',
    maxTokens: 200000,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 98,
  },
  // OpenRouter (Free Tier)
  {
    model: 'google/gemma-3-12b-it:free',
    provider: 'openrouter',
    tier: 'economy',
    maxTokens: 16384,
    supportsCode: true,
    supportsReasoning: false,
    qualityScore: 70,
  },
  {
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    provider: 'openrouter',
    tier: 'standard',
    maxTokens: 128000,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 85,
  },
  {
    model: 'nousresearch/hermes-3-llama-3.1-405b:free',
    provider: 'openrouter',
    tier: 'premium',
    maxTokens: 128000,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 90,
  },
  // Groq
  {
    model: 'llama-3.1-8b-instant',
    provider: 'groq',
    tier: 'economy',
    maxTokens: 8192,
    supportsCode: false,
    supportsReasoning: false,
    qualityScore: 68,
  },
  {
    model: 'llama-3.3-70b-versatile',
    provider: 'groq',
    tier: 'standard',
    maxTokens: 8192,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 86,
  },
  {
    model: 'mixtral-8x7b-32768',
    provider: 'groq',
    tier: 'premium',
    maxTokens: 32768,
    supportsCode: true,
    supportsReasoning: true,
    qualityScore: 82,
  },
];

const CODE_KEYWORDS = [
  'code', 'function', 'class', 'debug', 'implement', 'algorithm',
  'typescript', 'javascript', 'python', 'sql', 'api', 'refactor',
  'bug', 'error', 'compile', 'runtime', 'async', 'promise', 'regex',
];

const REASONING_KEYWORDS = [
  'analyze', 'explain', 'compare', 'evaluate', 'reason', 'why',
  'how does', 'what is the difference', 'pros and cons', 'tradeoffs',
  'step by step', 'think through', 'logic', 'argument', 'philosophy',
];

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function detectsCodeIntent(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return CODE_KEYWORDS.some((kw) => new RegExp(`\\b${escapeRegex(kw)}\\b`).test(lower));
}

export function detectsReasoningIntent(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return REASONING_KEYWORDS.some((kw) => new RegExp(`\\b${escapeRegex(kw)}\\b`).test(lower));
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface SelectModelOptions {
  prompt: string;
  priority: Priority;
  preferredProvider?: ProviderName;
  requestedModel?: string;
  strategy?: RoutingStrategy;
  availableProviders?: ProviderName[];
  disabledProviders?: ProviderName[];
}

export function selectModel(
  promptOrOptions: string | SelectModelOptions,
  priorityArg: Priority = 'medium',
  preferredProviderArg: ProviderName = 'openrouter',
): ModelSelection {
  const opts: SelectModelOptions =
    typeof promptOrOptions === 'string'
      ? {
          prompt: promptOrOptions,
          priority: priorityArg,
          preferredProvider: preferredProviderArg,
        }
      : promptOrOptions;

  const {
    prompt,
    priority,
    preferredProvider = 'openrouter',
    requestedModel,
    strategy = 'balanced',
    availableProviders,
    disabledProviders = [],
  } = opts;

  const tokenCount = estimateTokens(prompt);
  const hasCode = detectsCodeIntent(prompt);
  const hasReasoning = detectsReasoningIntent(prompt);

  let targetTier: ModelTier;
  let baseReason: string;

  if (strategy === 'lowest_cost') {
    targetTier = 'economy';
    baseReason = 'Lowest Cost strategy prioritizing minimal token expenditure';
  } else if (strategy === 'quality' || priority === 'high') {
    targetTier = 'premium';
    baseReason =
      strategy === 'quality'
        ? 'Quality Priority strategy selecting highest-capability model'
        : 'High priority request selecting premium model';
  } else if (hasCode) {
    targetTier = 'standard';
    baseReason = 'Code-related prompt detected — selecting code-capable model';
  } else if (hasReasoning) {
    targetTier = 'standard';
    baseReason = 'Reasoning/analysis prompt detected — selecting capable model';
  } else if (tokenCount > 300) {
    targetTier = 'standard';
    baseReason = `Long prompt (${tokenCount} tokens) requiring larger context window`;
  } else {
    targetTier = 'economy';
    baseReason = `${priority === 'low' ? 'Low' : 'Medium'} priority general prompt — selecting cost-efficient model`;
  }

  const candidatesEvaluated: RoutingCandidateSummary[] = [];
  const rejectedCandidates: RoutingCandidateSummary[] = [];
  const eligible: ModelSpec[] = [];

  for (const spec of MODEL_REGISTRY) {
    const estCost = predictCost(prompt, spec.model).estimatedCost;
    candidatesEvaluated.push({
      model: spec.model,
      provider: spec.provider,
      tier: spec.tier,
      estimatedCost: estCost,
    });

    if (disabledProviders.includes(spec.provider)) {
      rejectedCandidates.push({
        model: spec.model,
        provider: spec.provider,
        tier: spec.tier,
        estimatedCost: estCost,
        reason: `Provider ${spec.provider} is disabled`,
      });
      continue;
    }

    if (availableProviders && availableProviders.length > 0 && !availableProviders.includes(spec.provider)) {
      rejectedCandidates.push({
        model: spec.model,
        provider: spec.provider,
        tier: spec.tier,
        estimatedCost: estCost,
        reason: `Provider ${spec.provider} has no API key configured`,
      });
      continue;
    }

    if (!providerHealthService.isHealthy(spec.provider)) {
      rejectedCandidates.push({
        model: spec.model,
        provider: spec.provider,
        tier: spec.tier,
        estimatedCost: estCost,
        reason: `Provider ${spec.provider} circuit breaker is open`,
      });
      continue;
    }

    if (spec.maxTokens < tokenCount) {
      rejectedCandidates.push({
        model: spec.model,
        provider: spec.provider,
        tier: spec.tier,
        estimatedCost: estCost,
        reason: `Context limit (${spec.maxTokens}) below estimated ${tokenCount} tokens`,
      });
      continue;
    }

    if (hasCode && !spec.supportsCode && strategy !== 'preferred') {
      rejectedCandidates.push({
        model: spec.model,
        provider: spec.provider,
        tier: spec.tier,
        estimatedCost: estCost,
        reason: 'Model does not support code generation requirement',
      });
      continue;
    }

    eligible.push(spec);
  }

  const pool = eligible.length > 0 ? eligible : MODEL_REGISTRY;

  let selected: ModelSpec | undefined;

  // Explicit user-requested model (when strategy is 'preferred' or model was explicitly chosen)
  if (requestedModel) {
    const exactMatch = pool.find((m) => m.model === requestedModel);
    if (exactMatch) {
      selected = exactMatch;
    }
  }

  if (!selected) {
    const tierMatches = pool.filter((m) => m.tier === targetTier);
    const activePool = tierMatches.length > 0 ? tierMatches : pool;

    switch (strategy) {
      case 'lowest_cost': {
        selected = [...activePool].sort((a, b) => {
          const costA = resolvePricing(a.model).inputPer1K + resolvePricing(a.model).outputPer1K;
          const costB = resolvePricing(b.model).inputPer1K + resolvePricing(b.model).outputPer1K;
          return costA - costB || b.qualityScore - a.qualityScore;
        })[0];
        break;
      }
      case 'lowest_latency': {
        selected = [...activePool].sort((a, b) => {
          const latA = providerHealthService.getAvgLatencyMs(a.provider);
          const latB = providerHealthService.getAvgLatencyMs(b.provider);
          return latA - latB;
        })[0];
        break;
      }
      case 'quality': {
        selected = [...activePool].sort((a, b) => b.qualityScore - a.qualityScore)[0];
        break;
      }
      case 'preferred': {
        selected = activePool.find((m) => m.provider === preferredProvider) ?? activePool[0];
        break;
      }
      case 'balanced':
      default: {
        const preferred = activePool.find((m) => m.provider === preferredProvider);
        if (preferred) {
          selected = preferred;
        } else {
          selected = [...activePool].sort((a, b) => {
            const costA = resolvePricing(a.model).inputPer1K + resolvePricing(a.model).outputPer1K;
            const costB = resolvePricing(b.model).inputPer1K + resolvePricing(b.model).outputPer1K;
            const scoreA = a.qualityScore / (costA * 1000 + 1);
            const scoreB = b.qualityScore / (costB * 1000 + 1);
            return scoreB - scoreA;
          })[0];
        }
        break;
      }
    }
  }

  if (!selected) {
    throw new Error(`No model found for tier: ${targetTier}`);
  }

  const overriddenReason =
    requestedModel && requestedModel !== selected.model
      ? `Requested model ${requestedModel} was unavailable/ineligible; routed to ${selected.model} via ${strategy} strategy.`
      : `${selected.model} (${selected.provider}) selected under ${strategy} strategy — ${baseReason}.`;

  const routingDecision: RoutingExplanation = {
    strategy,
    selectedModel: selected.model,
    selectedProvider: selected.provider,
    requestedModel,
    requestedProvider: preferredProvider,
    candidatesEvaluated,
    rejectedCandidates,
    explanation: overriddenReason,
  };

  return {
    model: selected.model,
    provider: selected.provider,
    tier: selected.tier,
    reason: overriddenReason,
    strategy,
    routingDecision,
  };
}

export function getCheapestModel(): ModelSpec {
  return [...MODEL_REGISTRY].sort((a, b) => {
    const costA = resolvePricing(a.model).inputPer1K + resolvePricing(a.model).outputPer1K;
    const costB = resolvePricing(b.model).inputPer1K + resolvePricing(b.model).outputPer1K;
    return costA - costB;
  })[0]!;
}

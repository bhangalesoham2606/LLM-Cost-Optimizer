/**
 * Model Selector
 *
 * Rule-based model selection engine. Chooses the most cost-effective model
 * that can handle the given request. Designed to be replaceable with an
 * ML classifier without changing any downstream code.
 */
import type { ModelSelection, Priority } from '../../types/request.types';

// ─── Model Registry ──────────────────────────────────────────────────────────

interface ModelSpec {
  model: string;
  provider: 'openai' | 'claude' | 'openrouter' | 'groq';
  tier: 'economy' | 'standard' | 'premium';
  maxTokens: number;
  supportsCode: boolean;
  supportsReasoning: boolean;
}

const MODEL_REGISTRY: ModelSpec[] = [
  // Economy tier
  {
    model: 'gpt-3.5-turbo',
    provider: 'openai',
    tier: 'economy',
    maxTokens: 4096,
    supportsCode: false,
    supportsReasoning: false,
  },
  {
    model: 'claude-haiku-3-5-latest',
    provider: 'claude',
    tier: 'economy',
    maxTokens: 8192,
    supportsCode: true,
    supportsReasoning: false,
  },
  // Standard tier
  {
    model: 'gpt-4o-mini',
    provider: 'openai',
    tier: 'standard',
    maxTokens: 16384,
    supportsCode: true,
    supportsReasoning: true,
  },
  {
    model: 'claude-sonnet-4-5',
    provider: 'claude',
    tier: 'standard',
    maxTokens: 32768,
    supportsCode: true,
    supportsReasoning: true,
  },
  // Premium tier
  {
    model: 'gpt-4o',
    provider: 'openai',
    tier: 'premium',
    maxTokens: 128000,
    supportsCode: true,
    supportsReasoning: true,
  },
  {
    model: 'claude-opus-4-5',
    provider: 'claude',
    tier: 'premium',
    maxTokens: 200000,
    supportsCode: true,
    supportsReasoning: true,
  },
  // OpenRouter models (Free Tier)
  {
    model: 'google/gemma-3-12b-it:free',
    provider: 'openrouter',
    tier: 'economy',
    maxTokens: 16384,
    supportsCode: true,
    supportsReasoning: false,
  },
  {
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    provider: 'openrouter',
    tier: 'standard',
    maxTokens: 128000,
    supportsCode: true,
    supportsReasoning: true,
  },
  {
    model: 'nousresearch/hermes-3-llama-3.1-405b:free',
    provider: 'openrouter',
    tier: 'premium',
    maxTokens: 128000,
    supportsCode: true,
    supportsReasoning: true,
  },
  // Groq models
  {
    model: 'llama-3.1-8b-instant',
    provider: 'groq',
    tier: 'economy',
    maxTokens: 8192,
    supportsCode: false,
    supportsReasoning: false,
  },
  {
    model: 'llama-3.3-70b-versatile',
    provider: 'groq',
    tier: 'standard',
    maxTokens: 8192,
    supportsCode: true,
    supportsReasoning: true,
  },
  {
    model: 'mixtral-8x7b-32768',
    provider: 'groq',
    tier: 'premium',
    maxTokens: 32768,
    supportsCode: true,
    supportsReasoning: true,
  },
];

// ─── Keyword Detectors ───────────────────────────────────────────────────────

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

function detectsCodeIntent(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return CODE_KEYWORDS.some((kw) => lower.includes(kw));
}

function detectsReasoningIntent(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return REASONING_KEYWORDS.some((kw) => lower.includes(kw));
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ─── Selection Logic ─────────────────────────────────────────────────────────

/**
 * Selects the optimal model based on prompt characteristics and priority.
 *
 * Selection matrix:
 * - High priority → always premium
 * - Code intent → standard (capable model)
 * - Reasoning intent → standard
 * - Long prompt (>300 tokens) → standard (needs larger context)
 * - Everything else → economy
 */
export function selectModel(
  prompt: string,
  priority: Priority,
  preferredProvider: 'openai' | 'claude' | 'openrouter' | 'groq' = 'openrouter',
): ModelSelection {
  const tokenCount = estimateTokens(prompt);
  const hasCode = detectsCodeIntent(prompt);
  const hasReasoning = detectsReasoningIntent(prompt);

  let targetTier: 'economy' | 'standard' | 'premium';
  let reason: string;

  if (priority === 'high') {
    targetTier = 'premium';
    reason = 'High priority request — using premium model for best quality';
  } else if (hasCode) {
    targetTier = 'standard';
    reason = 'Code-related prompt detected — using code-capable model';
  } else if (hasReasoning) {
    targetTier = 'standard';
    reason = 'Reasoning/analysis prompt detected — using standard model';
  } else if (tokenCount > 300) {
    targetTier = 'standard';
    reason = `Long prompt (${tokenCount} tokens) — using standard model for context`;
  } else if (priority === 'medium') {
    targetTier = 'economy';
    reason = 'Short, general prompt at medium priority — using economy model';
  } else {
    // low priority
    targetTier = 'economy';
    reason = 'Low priority request — using economy model to minimize cost';
  }

  // Find matching model preferring the user's preferred provider
  const candidates = MODEL_REGISTRY.filter(
    (m) => m.tier === targetTier,
  );

  const preferred = candidates.find((m) => m.provider === preferredProvider);
  const selected = preferred ?? candidates[0];

  if (!selected) {
    throw new Error(`No model found for tier: ${targetTier}`);
  }

  return {
    model: selected.model,
    provider: selected.provider,
    tier: selected.tier,
    reason,
  };
}

/**
 * Returns cheapest economy model — used for cost savings calculation.
 */
export function getCheapestModel(): ModelSpec {
  return MODEL_REGISTRY.filter((m) => m.tier === 'economy')[0]!;
}

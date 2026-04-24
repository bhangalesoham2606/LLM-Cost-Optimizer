/**
 * Shared TypeScript types for the LLM Cost Optimizer system.
 * Updated: Added debug mode, semantic cache, and savings types.
 */

// ─── Request / Response ─────────────────────────────────────────────────────

export type Priority = 'low' | 'medium' | 'high';

export interface GenerateRequest {
  prompt: string;
  priority: Priority;
  userId: string;
  debug?: boolean;           // When true, response includes debug metadata
}

export interface GenerateResponse {
  response: string;
  modelUsed: string;
  tokensUsed: number;
  estimatedCost: number;
  actualCost: number;
  cached: boolean;
  cacheType?: 'exact' | 'semantic' | null;
  latencyMs: number;
  savings?: number;          // vs naive GPT-4o cost
  debug?: DebugInfo;         // Only present when debug: true
}

// ─── Debug Mode ──────────────────────────────────────────────────────────────

export interface DebugInfo {
  selectedModel: string;
  modelSelectionReason: string;
  modelTier: string;
  cacheDecision: CacheDecision;
  optimizationSteps: OptimizationStep[];
  costBreakdown: CostBreakdown;
  promptStats: PromptStats;
}

export interface CacheDecision {
  redisChecked: boolean;
  redisHit: boolean;
  semanticChecked: boolean;
  semanticHit: boolean;
  semanticSimilarity?: number;
  cacheKey?: string;
}

export interface OptimizationStep {
  stage: string;
  before: string;
  after: string;
  tokensSaved: number;
}

export interface CostBreakdown {
  estimatedCost: number;
  actualCost: number;
  naiveCost: number;        // What it would cost on GPT-4o with no optimization
  savings: number;
  savingsPercent: number;
}

export interface PromptStats {
  originalLength: number;
  optimizedLength: number;
  originalTokens: number;
  optimizedTokens: number;
  tokenReduction: number;
}

// ─── Provider Layer ──────────────────────────────────────────────────────────

export interface ProviderRequest {
  prompt: string;
  model: string;
  maxTokens?: number;
}

export interface ProviderResponse {
  content: string;
  tokensInput: number;
  tokensOutput: number;
  tokensTotal: number;
  model: string;
}

// ─── Optimizer Engine ────────────────────────────────────────────────────────

export interface OptimizedPrompt {
  original: string;
  optimized: string;
  tokenReduction: number;
  steps: OptimizationStep[];
}

export type ModelTier = 'economy' | 'standard' | 'premium';

export interface ModelSelection {
  model: string;
  provider: ProviderName;
  tier: ModelTier;
  reason: string;
}

export interface CostPrediction {
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedTotalTokens: number;
  estimatedCost: number;
  pricePerInputToken: number;
  pricePerOutputToken: number;
}

export interface OptimizerResult {
  response: string;
  modelUsed: string;
  provider: ProviderName;
  tokensInput: number;
  tokensOutput: number;
  tokensTotal: number;
  actualCost: number;
  estimatedCost: number;
  naiveCost: number;
  savings: number;
  cached: boolean;
  cacheType: 'exact' | 'semantic' | null;
  optimizedPrompt: string;
  latencyMs: number;
  debug?: DebugInfo;
}

// ─── Semantic Cache ───────────────────────────────────────────────────────────

export interface SemanticCacheEntry {
  id: string;
  prompt: string;
  response: string;
  model: string;
  tokensTotal: number;
  similarity: number;
}

export interface EmbeddingResult {
  embedding: number[];
  model: string;
  tokensUsed: number;
}

// ─── Provider Registry ───────────────────────────────────────────────────────

export type ProviderName = 'openai' | 'claude' | 'openrouter' | 'groq';

// ─── Analytics ───────────────────────────────────────────────────────────────

export interface ModelDistribution {
  [model: string]: number;
}

export interface AnalyticsResponse {
  totalRequests: number;
  totalCost: number;
  avgCostPerRequest: number;
  totalSavings: number;
  avgSavingsPercent: number;
  cachedRequests: number;
  exactCacheHits: number;
  semanticCacheHits: number;
  cacheHitRate: number;
  semanticCacheHitRate: number;
  totalTokensUsed: number;
  modelDistribution: ModelDistribution;
  providerDistribution: Record<ProviderName, number>;
}

// ─── Errors ──────────────────────────────────────────────────────────────────

export interface AppError {
  code: string;
  message: string;
  statusCode: number;
  details?: unknown;
}

/**
 * Shared TypeScript types for the LLM Cost Optimizer system.
 */

// ─── Request / Response ─────────────────────────────────────────────────────

export type Priority = 'low' | 'medium' | 'high';

export type RoutingStrategy =
  | 'lowest_cost'
  | 'lowest_latency'
  | 'balanced'
  | 'quality'
  | 'preferred';

export type ProviderName = 'openai' | 'claude' | 'openrouter' | 'groq';

export interface GenerateRequest {
  prompt: string;
  systemPrompt?: string;
  priority: Priority;
  userId: string;
  apiKeyId?: string;
  provider?: ProviderName;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  optimizePrompt?: boolean;
  bypassCache?: boolean;
  routingStrategy?: RoutingStrategy;
  debug?: boolean;
}

export interface GenerateResponse {
  response: string;
  modelUsed: string;
  provider: ProviderName;
  tokensInput?: number;
  tokensOutput?: number;
  tokensUsed: number;
  estimatedCost: number;
  actualCost: number;
  inputCost?: number;
  outputCost?: number;
  cached: boolean;
  cacheType?: 'exact' | 'semantic' | null;
  latencyMs: number;
  savings?: number;
  savingsSource?: string | null;
  routingStrategy?: RoutingStrategy;
  routingDecision?: RoutingExplanation;
  fallbackUsed?: boolean;
  debug?: DebugInfo;
}

// ─── Routing Explainability ──────────────────────────────────────────────────

export interface RoutingCandidateSummary {
  model: string;
  provider: ProviderName;
  tier: ModelTier;
  estimatedCost: number;
  reason?: string;
}

export interface RoutingExplanation {
  strategy: RoutingStrategy;
  selectedModel: string;
  selectedProvider: ProviderName;
  requestedModel?: string;
  requestedProvider?: ProviderName;
  candidatesEvaluated: RoutingCandidateSummary[];
  rejectedCandidates: RoutingCandidateSummary[];
  explanation: string;
  fallbackUsed?: boolean;
  fallbackReason?: string;
}

// ─── Debug Mode ──────────────────────────────────────────────────────────────

export interface DebugInfo {
  selectedModel: string;
  modelSelectionReason: string;
  modelTier: string;
  routingStrategy?: RoutingStrategy;
  routingDecision?: RoutingExplanation;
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
  bypassed?: boolean;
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
  inputCost?: number;
  outputCost?: number;
  naiveCost: number;
  savings: number;
  savingsPercent: number;
  pricingVersion?: string;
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
  systemPrompt?: string;
  model: string;
  maxTokens?: number;
  temperature?: number;
}

export interface ProviderResponse {
  content: string;
  tokensInput: number;
  tokensOutput: number;
  tokensTotal: number;
  model: string;
  retryCount?: number;
  providerLatencyMs?: number;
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
  strategy: RoutingStrategy;
  routingDecision: RoutingExplanation;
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
  requestedModel?: string;
  requestedProvider?: ProviderName;
  tokensInput: number;
  tokensOutput: number;
  tokensTotal: number;
  inputCost: number;
  outputCost: number;
  actualCost: number;
  estimatedCost: number;
  naiveCost: number;
  savings: number;
  savingsSource: 'exact_cache' | 'semantic_cache' | 'routing' | 'prompt_optimization' | null;
  pricingVersion: string;
  cached: boolean;
  cacheType: 'exact' | 'semantic' | null;
  similarityScore?: number;
  optimizedPrompt: string;
  routingStrategy: RoutingStrategy;
  routingDecision: RoutingExplanation;
  retryCount: number;
  fallbackUsed: boolean;
  providerLatencyMs?: number;
  latencyMs: number;
  debug?: DebugInfo;
}

// ─── Semantic Cache ───────────────────────────────────────────────────────────

export interface SemanticCacheEntry {
  id: string;
  prompt: string;
  response: string;
  model: string;
  provider?: string | null;
  tokensTotal: number;
  similarity: number;
}

export interface EmbeddingResult {
  embedding: number[];
  model: string;
  tokensUsed: number;
}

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
  avgLatencyMs?: number;
  modelDistribution: ModelDistribution;
  providerDistribution: Record<string, number>;
}

// ─── Errors ──────────────────────────────────────────────────────────────────

export interface AppError {
  code: string;
  message: string;
  statusCode: number;
  details?: unknown;
}

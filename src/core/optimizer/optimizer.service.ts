/**
 * Optimizer Service — Main Pipeline Orchestrator
 *
 * 9-step pipeline with runtime OptimizerConfig, tenant-isolated caching,
 * explainable model routing, circuit-breaking failover, and granular cost breakdown.
 */
import { optimizePrompt } from './prompt.optimizer';
import { selectModel } from './model.selector';
import { predictCost, calculateCostBreakdown, PRICING_VERSION } from './cost.predictor';
import { calculateSavings } from './savings.calculator';
import { getRegisteredProviders, routeToProviderWithMeta } from './model.router';
import { cacheService } from '../../cache/cache.service';
import { semanticCacheService } from '../../cache/semantic.cache.service';
import { configService } from '../../services/config.service';
import { hashPrompt } from '../../utils/hash';
import { logger } from '../../utils/logger';
import { env } from '../../config/env';
import type {
  GenerateRequest,
  OptimizerResult,
  DebugInfo,
  CacheDecision,
  PromptStats,
  CostBreakdown,
  ModelSelection,
  CostPrediction,
  OptimizationStep,
  ProviderName,
  RoutingExplanation,
  RoutingStrategy,
} from '../../types/request.types';

export class OptimizerService {
  async process(request: GenerateRequest): Promise<OptimizerResult> {
    const startTime = Date.now();
    const {
      prompt,
      systemPrompt,
      priority,
      userId,
      provider: requestedProvider,
      model: requestedModel,
      temperature,
      maxTokens,
      optimizePrompt: shouldOptimize = true,
      bypassCache = false,
      routingStrategy,
      debug = false,
    } = request;

    const runtimeConfig = await configService.getConfig();
    const activeStrategy: RoutingStrategy = routingStrategy ?? runtimeConfig.defaultStrategy ?? 'balanced';

    // Step 1: Optimize the prompt (unless disabled by user)
    const optimized = shouldOptimize
      ? optimizePrompt(prompt)
      : {
          original: prompt,
          optimized: prompt.trim(),
          tokenReduction: 0,
          steps: [],
        };

    // Step 2: Select model using strategy, capabilities, and healthy configured providers
    const availableProviders = getRegisteredProviders();
    const modelSelection = selectModel({
      prompt: optimized.optimized,
      priority,
      preferredProvider: requestedProvider ?? env.DEFAULT_PROVIDER,
      requestedModel,
      strategy: activeStrategy,
      availableProviders,
      disabledProviders: runtimeConfig.disabledProviders,
    });

    // Step 3: Predict cost
    const costPrediction = predictCost(optimized.optimized, modelSelection.model);

    // Step 4: Exact Redis cache check (scoped to userId + systemPrompt + model + temperature)
    const cacheScope = `${userId}:${modelSelection.model}:${systemPrompt ?? ''}:${temperature ?? 0.7}`;
    const cacheKey = hashPrompt(optimized.optimized, cacheScope);
    const cacheDecision: CacheDecision = {
      redisChecked: !bypassCache && runtimeConfig.exactCacheEnabled,
      redisHit: false,
      semanticChecked: false,
      semanticHit: false,
      cacheKey,
      bypassed: bypassCache,
    };

    if (!bypassCache && runtimeConfig.exactCacheEnabled) {
      const exactCached = await cacheService.get(cacheKey);
      if (exactCached) {
        cacheDecision.redisHit = true;
        const savings = calculateSavings(prompt, 0, 0, 0, {
          cacheType: 'exact',
          tokenReduction: optimized.tokenReduction,
          modelUsed: exactCached.model,
        });

        const resolvedProvider = exactCached.provider ?? modelSelection.provider;

        return this.buildResult({
          response: exactCached.response,
          model: exactCached.model,
          actualProvider: resolvedProvider,
          requestedModel,
          requestedProvider,
          modelSelection,
          tokensInput: 0,
          tokensOutput: 0,
          tokensTotal: exactCached.tokensTotal,
          inputCost: 0,
          outputCost: 0,
          actualCost: 0,
          costPrediction,
          savings,
          cached: true,
          cacheType: 'exact',
          optimizedPrompt: optimized.optimized,
          retryCount: 0,
          fallbackUsed: false,
          latencyMs: Date.now() - startTime,
          debug,
          cacheDecision,
          optimizationSteps: optimized.steps,
          originalPrompt: prompt,
        });
      }
    }

    // Step 5: Semantic cache check (user-isolated + TTL-enforced)
    let semanticEmbedding: number[] = [];
    if (!bypassCache && runtimeConfig.semanticCacheEnabled) {
      cacheDecision.semanticChecked = true;
      const semanticResult = await semanticCacheService.lookup(optimized.optimized, {
        userId,
        priority,
        provider: requestedProvider,
        threshold: runtimeConfig.similarityThreshold,
        enabled: runtimeConfig.semanticCacheEnabled,
      });
      semanticEmbedding = semanticResult.embedding;

      if (semanticResult.hit && semanticResult.entry) {
        cacheDecision.semanticHit = true;
        cacheDecision.semanticSimilarity = semanticResult.similarityScore;

        const savings = calculateSavings(prompt, 0, 0, 0, {
          cacheType: 'semantic',
          tokenReduction: optimized.tokenReduction,
          modelUsed: semanticResult.entry.model,
        });

        const resolvedProvider = (semanticResult.entry.provider as ProviderName) || modelSelection.provider;

        return this.buildResult({
          response: semanticResult.entry.response,
          model: semanticResult.entry.model,
          actualProvider: resolvedProvider,
          requestedModel,
          requestedProvider,
          modelSelection,
          tokensInput: 0,
          tokensOutput: 0,
          tokensTotal: semanticResult.entry.tokensTotal,
          inputCost: 0,
          outputCost: 0,
          actualCost: 0,
          costPrediction,
          savings,
          cached: true,
          cacheType: 'semantic',
          similarityScore: semanticResult.similarityScore,
          optimizedPrompt: optimized.optimized,
          retryCount: 0,
          fallbackUsed: false,
          latencyMs: Date.now() - startTime,
          debug,
          cacheDecision,
          optimizationSteps: optimized.steps,
          originalPrompt: prompt,
        });
      }
    }

    // Step 6: Route & execute with circuit breaker & failover
    const execution = await routeToProviderWithMeta(
      {
        prompt: optimized.optimized,
        systemPrompt,
        model: modelSelection.model,
        maxTokens,
        temperature,
      },
      modelSelection.provider,
      runtimeConfig.disabledProviders,
    );

    const { response: providerResponse, actualProvider, fallbackUsed, fallbackReason } = execution;

    // Step 7: Actual cost breakdown
    const costDetails = calculateCostBreakdown(
      providerResponse.model,
      providerResponse.tokensInput,
      providerResponse.tokensOutput,
    );

    // Step 8: Savings calculation
    const savings = calculateSavings(
      prompt,
      providerResponse.tokensInput,
      providerResponse.tokensOutput,
      costDetails.totalCost,
      {
        cacheType: null,
        tokenReduction: optimized.tokenReduction,
        modelUsed: providerResponse.model,
      },
    );

    const latencyMs = Date.now() - startTime;

    logger.info(
      {
        model: providerResponse.model,
        provider: actualProvider,
        fallbackUsed,
        tokensTotal: providerResponse.tokensTotal,
        actualCost: costDetails.totalCost,
        savings: savings.savings,
        latencyMs,
      },
      'Provider call completed',
    );

    // Step 9: Store in caches (non-blocking)
    if (!bypassCache && runtimeConfig.exactCacheEnabled) {
      void cacheService.set(
        cacheKey,
        {
          response: providerResponse.content,
          model: providerResponse.model,
          provider: actualProvider,
          userId,
          promptPreview: optimized.optimized.slice(0, 120),
          tokensTotal: providerResponse.tokensTotal,
          cachedAt: new Date().toISOString(),
        },
        runtimeConfig.cacheTtlSeconds,
      );
    }

    if (!bypassCache && runtimeConfig.semanticCacheEnabled && semanticEmbedding.length > 0) {
      void semanticCacheService.store({
        userId,
        prompt: optimized.optimized,
        embedding: semanticEmbedding,
        response: providerResponse.content,
        model: providerResponse.model,
        provider: actualProvider,
        priority,
        tokensTotal: providerResponse.tokensTotal,
        ttlSeconds: runtimeConfig.semanticTtlSeconds,
        enabled: runtimeConfig.semanticCacheEnabled,
      });
    }

    return this.buildResult({
      response: providerResponse.content,
      model: providerResponse.model,
      actualProvider,
      requestedModel,
      requestedProvider,
      modelSelection,
      tokensInput: providerResponse.tokensInput,
      tokensOutput: providerResponse.tokensOutput,
      tokensTotal: providerResponse.tokensTotal,
      inputCost: costDetails.inputCost,
      outputCost: costDetails.outputCost,
      actualCost: costDetails.totalCost,
      costPrediction,
      savings,
      cached: false,
      cacheType: null,
      optimizedPrompt: optimized.optimized,
      retryCount: providerResponse.retryCount ?? 0,
      fallbackUsed,
      fallbackReason,
      providerLatencyMs: providerResponse.providerLatencyMs,
      latencyMs,
      debug,
      cacheDecision,
      optimizationSteps: optimized.steps,
      originalPrompt: prompt,
    });
  }

  private buildResult(params: {
    response: string;
    model: string;
    actualProvider: ProviderName;
    requestedModel?: string;
    requestedProvider?: ProviderName;
    modelSelection: ModelSelection;
    tokensInput: number;
    tokensOutput: number;
    tokensTotal: number;
    inputCost: number;
    outputCost: number;
    actualCost: number;
    costPrediction: CostPrediction;
    savings: {
      naiveCost: number;
      optimizedCost: number;
      savings: number;
      savingsPercent: number;
      savingsSource: OptimizerResult['savingsSource'];
    };
    cached: boolean;
    cacheType: 'exact' | 'semantic' | null;
    similarityScore?: number;
    optimizedPrompt: string;
    retryCount: number;
    fallbackUsed: boolean;
    fallbackReason?: string;
    providerLatencyMs?: number;
    latencyMs: number;
    debug: boolean;
    cacheDecision: CacheDecision;
    optimizationSteps: OptimizationStep[];
    originalPrompt: string;
  }): OptimizerResult {
    const {
      response,
      model,
      actualProvider,
      requestedModel,
      requestedProvider,
      modelSelection,
      tokensInput,
      tokensOutput,
      tokensTotal,
      inputCost,
      outputCost,
      actualCost,
      costPrediction,
      savings,
      cached,
      cacheType,
      similarityScore,
      optimizedPrompt,
      retryCount,
      fallbackUsed,
      fallbackReason,
      providerLatencyMs,
      latencyMs,
      debug,
      cacheDecision,
      optimizationSteps,
      originalPrompt,
    } = params;

    const routingDecision: RoutingExplanation = {
      ...modelSelection.routingDecision,
      selectedModel: model,
      selectedProvider: actualProvider,
      fallbackUsed,
      fallbackReason,
    };

    const result: OptimizerResult = {
      response,
      modelUsed: model,
      provider: actualProvider,
      requestedModel,
      requestedProvider,
      tokensInput,
      tokensOutput,
      tokensTotal,
      inputCost,
      outputCost,
      actualCost,
      estimatedCost: costPrediction.estimatedCost,
      naiveCost: savings.naiveCost,
      savings: savings.savings,
      savingsSource: savings.savingsSource,
      pricingVersion: PRICING_VERSION,
      cached,
      cacheType,
      similarityScore,
      optimizedPrompt,
      routingStrategy: modelSelection.strategy,
      routingDecision,
      retryCount,
      fallbackUsed,
      providerLatencyMs,
      latencyMs,
    };

    if (debug) {
      const originalTokens = Math.ceil(originalPrompt.length / 4);
      const optimizedTokens = Math.ceil(optimizedPrompt.length / 4);

      const promptStats: PromptStats = {
        originalLength: originalPrompt.length,
        optimizedLength: optimizedPrompt.length,
        originalTokens,
        optimizedTokens,
        tokenReduction: Math.max(0, originalTokens - optimizedTokens),
      };

      const costBreakdown: CostBreakdown = {
        estimatedCost: costPrediction.estimatedCost,
        actualCost,
        inputCost,
        outputCost,
        naiveCost: savings.naiveCost,
        savings: savings.savings,
        savingsPercent: savings.savingsPercent,
        pricingVersion: PRICING_VERSION,
      };

      const debugInfo: DebugInfo = {
        selectedModel: model,
        modelSelectionReason: modelSelection.reason,
        modelTier: modelSelection.tier,
        routingStrategy: modelSelection.strategy,
        routingDecision,
        cacheDecision,
        optimizationSteps,
        costBreakdown,
        promptStats,
      };

      result.debug = debugInfo;
    }

    return result;
  }
}

export const optimizerService = new OptimizerService();

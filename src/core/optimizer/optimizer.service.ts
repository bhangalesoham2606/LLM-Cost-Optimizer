/**
 * Optimizer Service — Main Pipeline Orchestrator
 *
 * Upgraded pipeline (9 steps):
 * 1.  Prompt optimization (with step tracking for debug)
 * 2.  Model selection
 * 3.  Cost prediction
 * 4.  Redis cache check  (exact match — fast path)
 * 5.  Semantic cache check (similarity match — slower path, skipped on exact hit)
 * 6.  Provider routing & execution
 * 7.  Actual cost calculation
 * 8.  Savings calculation (vs naive approach)
 * 9.  Store in Redis + semantic cache + DB
 *
 * Debug mode: when request.debug = true, returns DebugInfo with full pipeline introspection.
 */
import { optimizePrompt } from './prompt.optimizer';
import { selectModel } from './model.selector';
import { predictCost, calculateActualCost } from './cost.predictor';
import { calculateSavings } from './savings.calculator';
import { routeToProvider } from './model.router';
import { cacheService } from '../../cache/cache.service';
import { semanticCacheService } from '../../cache/semantic.cache.service';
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
} from '../../types/request.types';

export class OptimizerService {
  async process(request: GenerateRequest): Promise<OptimizerResult> {
    const startTime = Date.now();
    const { prompt, priority, debug = false } = request;

    logger.info(
      { userId: request.userId, priority, promptLength: prompt.length, debug },
      'Optimizer pipeline started',
    );

    // ── Step 1: Optimize the prompt ──────────────────────────────────────────
    const optimized = optimizePrompt(prompt);
    logger.debug({ tokenReduction: optimized.tokenReduction }, 'Prompt optimized');

    // ── Step 2: Select model ─────────────────────────────────────────────────
    const modelSelection = selectModel(optimized.optimized, priority, env.DEFAULT_PROVIDER);
    logger.info(
      {
        model: modelSelection.model,
        tier: modelSelection.tier,
        reason: modelSelection.reason,
        provider: modelSelection.provider,
      },
      'Model selected',
    );

    // ── Step 3: Predict cost ─────────────────────────────────────────────────
    const costPrediction = predictCost(optimized.optimized, modelSelection.model);
    logger.debug({ estimatedCost: costPrediction.estimatedCost }, 'Cost predicted');

    // ── Step 4: Redis exact cache check ──────────────────────────────────────
    const cacheKey = hashPrompt(optimized.optimized, modelSelection.model);
    const cacheDecision: CacheDecision = {
      redisChecked: true,
      redisHit: false,
      semanticChecked: false,
      semanticHit: false,
      cacheKey,
    };

    const exactCached = await cacheService.get(cacheKey);

    if (exactCached) {
      cacheDecision.redisHit = true;
      logger.info({ cacheKey }, 'Redis exact cache HIT');

      const savings = calculateSavings(prompt, 0, 0, 0);

      return this.buildResult({
        response: exactCached.response,
        model: exactCached.model,
        modelSelection,
        tokensInput: 0,
        tokensOutput: 0,
        tokensTotal: exactCached.tokensTotal,
        actualCost: 0,
        costPrediction,
        savings,
        cached: true,
        cacheType: 'exact',
        optimizedPrompt: optimized.optimized,
        latencyMs: Date.now() - startTime,
        debug,
        cacheDecision,
        optimizationSteps: optimized.steps,
        originalPrompt: prompt,
      });
    }

    // ── Step 5: Semantic cache check ──────────────────────────────────────────
    cacheDecision.semanticChecked = true;
    const semanticResult = await semanticCacheService.lookup(optimized.optimized);

    if (semanticResult.hit && semanticResult.entry) {
      cacheDecision.semanticHit = true;
      cacheDecision.semanticSimilarity = semanticResult.similarityScore;
      logger.info(
        { similarity: semanticResult.similarityScore?.toFixed(4) },
        'Semantic cache HIT',
      );

      const savings = calculateSavings(prompt, 0, 0, 0);

      return this.buildResult({
        response: semanticResult.entry.response,
        model: semanticResult.entry.model,
        modelSelection,
        tokensInput: 0,
        tokensOutput: 0,
        tokensTotal: semanticResult.entry.tokensTotal,
        actualCost: 0,
        costPrediction,
        savings,
        cached: true,
        cacheType: 'semantic',
        optimizedPrompt: optimized.optimized,
        latencyMs: Date.now() - startTime,
        debug,
        cacheDecision,
        optimizationSteps: optimized.steps,
        originalPrompt: prompt,
      });
    }

    logger.debug({ cacheKey }, 'Cache MISS (exact + semantic) — calling provider');

    // ── Step 6: Route & execute ──────────────────────────────────────────────
    const providerResponse = await routeToProvider(
      optimized.optimized,
      modelSelection.model,
      modelSelection.provider,
    );

    // ── Step 7: Actual cost calculation ───────────────────────────────────────
    const actualCost = calculateActualCost(
      providerResponse.model,
      providerResponse.tokensInput,
      providerResponse.tokensOutput,
    );

    // ── Step 8: Savings calculation ──────────────────────────────────────────
    const savings = calculateSavings(
      prompt,
      providerResponse.tokensInput,
      providerResponse.tokensOutput,
      actualCost,
    );

    const latencyMs = Date.now() - startTime;

    logger.info(
      {
        model: providerResponse.model,
        tokensTotal: providerResponse.tokensTotal,
        actualCost,
        naiveCost: savings.naiveCost,
        savings: savings.savings,
        savingsPercent: savings.savingsPercent,
        latencyMs,
      },
      'Provider call completed',
    );

    // ── Step 9: Store in caches (non-blocking) ────────────────────────────────
    void cacheService.set(cacheKey, {
      response: providerResponse.content,
      model: providerResponse.model,
      tokensTotal: providerResponse.tokensTotal,
      cachedAt: new Date().toISOString(),
    });

    void semanticCacheService.store({
      prompt: optimized.optimized,
      embedding: semanticResult.embedding,  // Reuse embedding already generated on lookup
      response: providerResponse.content,
      model: providerResponse.model,
      tokensTotal: providerResponse.tokensTotal,
    });

    return this.buildResult({
      response: providerResponse.content,
      model: providerResponse.model,
      modelSelection,
      tokensInput: providerResponse.tokensInput,
      tokensOutput: providerResponse.tokensOutput,
      tokensTotal: providerResponse.tokensTotal,
      actualCost,
      costPrediction,
      savings,
      cached: false,
      cacheType: null,
      optimizedPrompt: optimized.optimized,
      latencyMs,
      debug,
      cacheDecision,
      optimizationSteps: optimized.steps,
      originalPrompt: prompt,
    });
  }

  // ─── Private: Result Builder ────────────────────────────────────────────────

  private buildResult(params: {
    response: string;
    model: string;
    modelSelection: ModelSelection;
    tokensInput: number;
    tokensOutput: number;
    tokensTotal: number;
    actualCost: number;
    costPrediction: CostPrediction;
    savings: { naiveCost: number; optimizedCost: number; savings: number; savingsPercent: number };
    cached: boolean;
    cacheType: 'exact' | 'semantic' | null;
    optimizedPrompt: string;
    latencyMs: number;
    debug: boolean;
    cacheDecision: CacheDecision;
    optimizationSteps: OptimizationStep[];
    originalPrompt: string;
  }): OptimizerResult {
    const {
      response, model, modelSelection, tokensInput, tokensOutput, tokensTotal,
      actualCost, costPrediction, savings, cached, cacheType, optimizedPrompt,
      latencyMs, debug, cacheDecision, optimizationSteps, originalPrompt,
    } = params;

    const result: OptimizerResult = {
      response,
      modelUsed: model,
      provider: modelSelection.provider,
      tokensInput,
      tokensOutput,
      tokensTotal,
      actualCost,
      estimatedCost: costPrediction.estimatedCost,
      naiveCost: savings.naiveCost,
      savings: savings.savings,
      cached,
      cacheType,
      optimizedPrompt,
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
        naiveCost: savings.naiveCost,
        savings: savings.savings,
        savingsPercent: savings.savingsPercent,
      };

      const debugInfo: DebugInfo = {
        selectedModel: model,
        modelSelectionReason: modelSelection.reason,
        modelTier: modelSelection.tier,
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

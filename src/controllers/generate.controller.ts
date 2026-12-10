/**
 * Generate Controller & Prompt Optimizer Preview Controller
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { optimizerService } from '../core/optimizer/optimizer.service';
import { optimizePrompt, estimateTokens } from '../core/optimizer/prompt.optimizer';
import { predictCost } from '../core/optimizer/cost.predictor';
import { requestService } from '../services/request.service';
import { budgetService, BudgetExceededError } from '../services/budget.service';
import { env } from '../config/env';
import { logger } from '../utils/logger';

const generateSchema = z.object({
  prompt: z
    .string()
    .min(1, 'Prompt cannot be empty')
    .max(32_000, 'Prompt exceeds maximum length of 32,000 characters'),
  systemPrompt: z.string().max(16_000).optional(),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  userId: z.string().optional(),
  provider: z.enum(['openai', 'claude', 'openrouter', 'groq']).optional(),
  model: z.string().max(128).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(16384).optional(),
  optimizePrompt: z.boolean().optional().default(true),
  bypassCache: z.boolean().optional().default(false),
  routingStrategy: z
    .enum(['lowest_cost', 'lowest_latency', 'balanced', 'quality', 'preferred'])
    .optional(),
  debug: z.boolean().optional().default(false),
});

export async function generateController(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const startTime = Date.now();
  const parsed = generateSchema.safeParse(request.body);

  if (!parsed.success) {
    reply.code(400).send({
      error: 'VALIDATION_ERROR',
      message: 'Invalid request body',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const userId = request.authenticatedUser?.id;
  const apiKeyId = request.authenticatedUser?.apiKeyId;

  if (!userId) {
    reply.code(401).send({ error: 'UNAUTHORIZED', message: 'User context missing' });
    return;
  }

  const {
    prompt,
    systemPrompt,
    priority,
    provider,
    model,
    temperature,
    maxTokens,
    optimizePrompt: shouldOptimize,
    bypassCache,
    routingStrategy,
    debug,
  } = parsed.data;

  // Enforce hard budget limits before making any upstream call
  try {
    await budgetService.checkHardLimits(userId, provider, model);
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      void requestService.saveFailure({
        userId,
        apiKeyId,
        prompt,
        systemPrompt,
        priority,
        status: 'blocked',
        errorMessage: err.message,
        model,
        provider,
        latencyMs: Date.now() - startTime,
      });

      reply.code(402).send({
        error: 'BUDGET_EXCEEDED',
        message: err.message,
        budgetName: err.budgetName,
        currentSpendUsd: err.currentSpendUsd,
        limitUsd: err.limitUsd,
      });
      return;
    }
    throw err;
  }

  try {
    const result = await optimizerService.process({
      prompt,
      systemPrompt,
      priority,
      userId,
      apiKeyId,
      provider,
      model,
      temperature,
      maxTokens,
      optimizePrompt: shouldOptimize,
      bypassCache,
      routingStrategy,
      debug,
    });

    const requestId = await requestService.save({
      userId,
      apiKeyId,
      prompt,
      systemPrompt,
      optimizedPrompt: result.optimizedPrompt,
      priority,
      result,
    });

    void budgetService.evaluateAlerts(userId, result.provider, result.modelUsed);

    const responseBody: Record<string, unknown> = {
      requestId,
      response: result.response,
      modelUsed: result.modelUsed,
      provider: result.provider,
      tokensInput: result.tokensInput,
      tokensOutput: result.tokensOutput,
      tokensUsed: result.tokensTotal,
      estimatedCost: result.estimatedCost,
      actualCost: result.actualCost,
      inputCost: result.inputCost,
      outputCost: result.outputCost,
      savings: result.savings,
      savingsSource: result.savingsSource,
      cached: result.cached,
      cacheType: result.cacheType,
      routingStrategy: result.routingStrategy,
      routingDecision: result.routingDecision,
      fallbackUsed: result.fallbackUsed,
      latencyMs: result.latencyMs,
    };

    if (debug && result.debug) {
      responseBody.debug = result.debug;
    }

    reply.code(200).send(responseBody);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    logger.error({ err, userId }, 'Generate request failed');

    void requestService.saveFailure({
      userId,
      apiKeyId,
      prompt,
      systemPrompt,
      priority,
      status: 'error',
      errorMessage: message,
      model,
      provider,
      latencyMs: Date.now() - startTime,
    });

    reply.code(502).send({
      error: 'PROVIDER_ERROR',
      message: 'Failed to get a response from the LLM provider',
      ...(env.NODE_ENV !== 'production' ? { details: message } : {}),
    });
  }
}

const previewSchema = z.object({
  prompt: z.string().min(1).max(32_000),
  model: z.string().optional().default('gpt-4o'),
});

export async function optimizePreviewController(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const parsed = previewSchema.safeParse(request.body);
  if (!parsed.success) {
    reply.code(400).send({
      error: 'VALIDATION_ERROR',
      message: 'Invalid preview request',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { prompt, model } = parsed.data;
  const result = optimizePrompt(prompt);
  const originalTokens = estimateTokens(result.original);
  const optimizedTokens = estimateTokens(result.optimized);
  const originalCost = predictCost(result.original, model).estimatedCost;
  const optimizedCost = predictCost(result.optimized, model).estimatedCost;

  reply.code(200).send({
    original: result.original,
    optimized: result.optimized,
    originalChars: result.original.length,
    optimizedChars: result.optimized.length,
    originalEstimatedTokens: originalTokens,
    optimizedEstimatedTokens: optimizedTokens,
    tokenReduction: result.tokenReduction,
    estimatedCostDifference: Number(Math.max(0, originalCost - optimizedCost).toFixed(8)),
    model,
    steps: result.steps,
  });
}

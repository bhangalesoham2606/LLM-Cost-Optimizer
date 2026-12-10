import { describe, it, expect } from 'vitest';
import {
  resolvePricing,
  calculateCostBreakdown,
  predictCost,
} from '../../src/core/optimizer/cost.predictor';
import { calculateSavings } from '../../src/core/optimizer/savings.calculator';
import {
  selectModel,
  detectsCodeIntent,
  detectsReasoningIntent,
  getCheapestModel,
} from '../../src/core/optimizer/model.selector';
import { optimizePrompt } from '../../src/core/optimizer/prompt.optimizer';
import { isNonRetryableProviderError } from '../../src/providers/base.provider';
import { cosineSimilarity, findMostSimilar } from '../../src/utils/cosine';
import { hashApiKey, getApiKeyPrefix, hashPrompt } from '../../src/utils/hash';
import { getPeriodStart } from '../../src/services/budget.service';

describe('Pricing & Cost Calculations', () => {
  it('resolves exact and version-suffixed model pricing', () => {
    expect(resolvePricing('gpt-4o-mini')).toEqual({ inputPer1K: 0.00015, outputPer1K: 0.0006 });
    expect(resolvePricing('gpt-4o-mini-2024-07-18')).toEqual({ inputPer1K: 0.00015, outputPer1K: 0.0006 });
    expect(resolvePricing('google/gemma-3-12b-it:free')).toEqual({ inputPer1K: 0, outputPer1K: 0 });
  });

  it('computes granular input/output cost breakdown', () => {
    const res = calculateCostBreakdown('gpt-4o', 1000, 500);
    expect(res.inputCost).toBeCloseTo(0.005, 6);
    expect(res.outputCost).toBeCloseTo(0.0075, 6);
    expect(res.totalCost).toBeCloseTo(0.0125, 6);
    expect(res.pricingVersion).toBe('2025-04');
  });

  it('predicts positive cost for paid models and 0 for free tier models', () => {
    expect(predictCost('Explain distributed caching', 'gpt-4o').estimatedCost).toBeGreaterThan(0);
    expect(predictCost('Explain distributed caching', 'google/gemma-3-12b-it:free').estimatedCost).toBe(0);
  });
});

describe('Savings Calculator', () => {
  it('attributes exact cache savings without double-counting', () => {
    const s = calculateSavings('What is PostgreSQL?', 0, 0, 0, { cacheType: 'exact' });
    expect(s.savings).toBeGreaterThan(0);
    expect(s.savingsPercent).toBe(100);
    expect(s.savingsSource).toBe('exact_cache');
  });

  it('uses actualTokensOut for short-prompt long-output calls', () => {
    const s = calculateSavings('Hi', 5, 1000, 0.0001, {
      cacheType: null,
      modelUsed: 'llama-3.1-8b-instant',
    });
    expect(s.naiveCost).toBeGreaterThan(0.01);
    expect(s.savings).toBeGreaterThan(0.01);
    expect(s.savingsSource).toBe('routing');
  });
});

describe('Model Selector & Routing Strategies', () => {
  it('uses word boundaries for intent detection (no false positives)', () => {
    expect(detectsCodeIntent('What is the capital of France?')).toBe(false);
    expect(detectsCodeIntent('Classify these classic cars')).toBe(false);
    expect(detectsCodeIntent('Write a TypeScript function to parse JSON')).toBe(true);
    expect(detectsReasoningIntent('Explain biological cells')).toBe(true); // "explain"
    expect(detectsReasoningIntent('A reasonable price for bread')).toBe(false);
  });

  it('respects lowest_cost, quality, and disabledProviders', () => {
    const low = selectModel({
      prompt: 'Hello',
      priority: 'medium',
      strategy: 'lowest_cost',
      availableProviders: ['openai', 'groq'],
    });
    expect(['groq', 'openai']).toContain(low.provider);
    expect(low.routingDecision.strategy).toBe('lowest_cost');

    const qual = selectModel({
      prompt: 'Hello',
      priority: 'medium',
      strategy: 'quality',
      availableProviders: ['openai', 'claude'],
      disabledProviders: ['claude'],
    });
    expect(qual.provider).toBe('openai');
    expect(qual.model).toBe('gpt-4o');
    expect(qual.routingDecision.rejectedCandidates.some((c) => c.provider === 'claude')).toBe(true);
  });

  it('getCheapestModel returns the lowest-priced economy model', () => {
    const cheapest = getCheapestModel();
    expect(cheapest.tier).toBe('economy');
    expect(cheapest.model).toBe('google/gemma-3-12b-it:free');
  });
});

describe('Prompt Optimizer', () => {
  it('removes filler and duplicate sentences while preserving code blocks', () => {
    const input =
      'Can you please   explain this code?\nExplain this code?\n```ts\nconst  x =   1;\n```';
    const out = optimizePrompt(input);
    expect(out.optimized).toContain('```ts\nconst  x =   1;\n```');
    expect(out.optimized.toLowerCase()).not.toContain('can you please');
    expect(out.tokenReduction).toBeGreaterThan(0);
  });

  it('never strips a filler-only prompt to empty string', () => {
    const out = optimizePrompt('Can you please');
    expect(out.optimized.length).toBeGreaterThan(0);
  });

  it('throws on empty prompt', () => {
    expect(() => optimizePrompt('   ')).toThrow('Prompt cannot be empty');
  });
});

describe('Retry Classification, Cosine, Hashing & Budgets', () => {
  it('classifies 4xx client errors as non-retryable except 408 and 429', () => {
    expect(isNonRetryableProviderError({ status: 400 })).toBe(true);
    expect(isNonRetryableProviderError({ status: 401 })).toBe(true);
    expect(isNonRetryableProviderError({ status: 404 })).toBe(true);
    expect(isNonRetryableProviderError({ status: 429 })).toBe(false);
    expect(isNonRetryableProviderError({ status: 500 })).toBe(false);
  });

  it('computes cosine similarity and matches above threshold', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
    const match = findMostSimilar(
      [1, 0],
      [
        { id: 'a', embedding: [0.5, 0.866] },
        { id: 'b', embedding: [0.99, 0.1] },
      ],
      0.9,
    );
    expect(match?.id).toBe('b');
  });

  it('hashes API keys deterministically and masks prefixes safely', () => {
    const key = 'llmopt_1234567890abcdef1234567890abcdef';
    expect(hashApiKey(key)).toHaveLength(64);
    expect(getApiKeyPrefix(key)).toBe('llmopt_1234...cdef');
    expect(hashPrompt('hello', 'gpt-4o')).toHaveLength(64);
  });

  it('computes UTC budget period start boundaries', () => {
    const ref = new Date('2026-04-15T14:30:00.000Z');
    expect(getPeriodStart('daily', ref).toISOString()).toBe('2026-04-15T00:00:00.000Z');
    expect(getPeriodStart('monthly', ref).toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });
});

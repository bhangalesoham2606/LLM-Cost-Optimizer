/**
 * Cost Predictor & Pricing Resolver
 *
 * Pre-execution cost estimation and post-execution input/output cost calculation
 * using versioned provider pricing tables.
 */
import type { CostPrediction } from '../../types/request.types';

export const PRICING_VERSION = '2025-04';

export interface PricingEntry {
  inputPer1K: number;
  outputPer1K: number;
}

export const PRICING_TABLE: Record<string, PricingEntry> = {
  // OpenAI
  'gpt-3.5-turbo': { inputPer1K: 0.0005, outputPer1K: 0.0015 },
  'gpt-4o-mini': { inputPer1K: 0.00015, outputPer1K: 0.0006 },
  'gpt-4o': { inputPer1K: 0.005, outputPer1K: 0.015 },
  'gpt-4-turbo': { inputPer1K: 0.01, outputPer1K: 0.03 },

  // Anthropic Claude
  'claude-haiku-3-5-latest': { inputPer1K: 0.0008, outputPer1K: 0.004 },
  'claude-sonnet-4-5': { inputPer1K: 0.003, outputPer1K: 0.015 },
  'claude-opus-4-5': { inputPer1K: 0.015, outputPer1K: 0.075 },

  // OpenRouter (Free Tier)
  'google/gemma-3-12b-it:free': { inputPer1K: 0, outputPer1K: 0 },
  'meta-llama/llama-3.3-70b-instruct:free': { inputPer1K: 0, outputPer1K: 0 },
  'nousresearch/hermes-3-llama-3.1-405b:free': { inputPer1K: 0, outputPer1K: 0 },

  // Groq
  'llama-3.1-8b-instant': { inputPer1K: 0.00005, outputPer1K: 0.00008 },
  'llama-3.3-70b-versatile': { inputPer1K: 0.00059, outputPer1K: 0.00079 },
  'mixtral-8x7b-32768': { inputPer1K: 0.00024, outputPer1K: 0.00024 },
};

const OUTPUT_TOKEN_MULTIPLIER = 0.5;

export function resolvePricing(model: string): PricingEntry {
  if (PRICING_TABLE[model]) return PRICING_TABLE[model]!;
  const matchedKey = Object.keys(PRICING_TABLE)
    .sort((a, b) => b.length - a.length)
    .find((key) => model.startsWith(key));
  return matchedKey ? PRICING_TABLE[matchedKey]! : { inputPer1K: 0.001, outputPer1K: 0.003 };
}

export function predictCost(prompt: string, model: string): CostPrediction {
  const pricing = resolvePricing(model);
  const estimatedInputTokens = Math.ceil(prompt.length / 4);
  const estimatedOutputTokens = Math.ceil(estimatedInputTokens * OUTPUT_TOKEN_MULTIPLIER);
  const estimatedTotalTokens = estimatedInputTokens + estimatedOutputTokens;

  const inputCost = (estimatedInputTokens / 1000) * pricing.inputPer1K;
  const outputCost = (estimatedOutputTokens / 1000) * pricing.outputPer1K;
  const estimatedCost = Number((inputCost + outputCost).toFixed(8));

  return {
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedTotalTokens,
    estimatedCost,
    pricePerInputToken: pricing.inputPer1K / 1000,
    pricePerOutputToken: pricing.outputPer1K / 1000,
  };
}

export function calculateCostBreakdown(
  model: string,
  tokensInput: number,
  tokensOutput: number,
): { inputCost: number; outputCost: number; totalCost: number; pricingVersion: string } {
  const pricing = resolvePricing(model);
  const inputCost = Number(((tokensInput / 1000) * pricing.inputPer1K).toFixed(8));
  const outputCost = Number(((tokensOutput / 1000) * pricing.outputPer1K).toFixed(8));
  return {
    inputCost,
    outputCost,
    totalCost: Number((inputCost + outputCost).toFixed(8)),
    pricingVersion: PRICING_VERSION,
  };
}

export function calculateActualCost(
  model: string,
  tokensInput: number,
  tokensOutput: number,
): number {
  return calculateCostBreakdown(model, tokensInput, tokensOutput).totalCost;
}

export function calculateSavings(
  actualCost: number,
  tokensInput: number,
  tokensOutput: number,
): number {
  const cheapestCost = calculateActualCost('gpt-4o-mini', tokensInput, tokensOutput);
  return Math.max(0, Number((cheapestCost - actualCost).toFixed(8)));
}

/**
 * Savings Calculator
 *
 * Computes USD and percentage savings compared to a naive unoptimized baseline
 * without double-counting across optimization sources.
 */
import { calculateActualCost } from './cost.predictor';
import { env } from '../../config/env';

export interface SavingsResult {
  naiveCost: number;
  optimizedCost: number;
  savings: number;
  savingsPercent: number;
  savingsSource: 'exact_cache' | 'semantic_cache' | 'routing' | 'prompt_optimization' | null;
}

export function calculateSavings(
  originalPrompt: string,
  actualTokensIn: number,
  actualTokensOut: number,
  actualCost: number,
  context?: {
    cacheType?: 'exact' | 'semantic' | null;
    tokenReduction?: number;
    modelUsed?: string;
  },
): SavingsResult {
  const naiveInputTokens = Math.max(actualTokensIn, Math.ceil(originalPrompt.length / 4));
  const naiveOutputTokens =
    actualTokensOut > 0 ? actualTokensOut : Math.ceil(naiveInputTokens * 0.5);

  const naiveCost = calculateActualCost(
    env.NAIVE_COST_MODEL,
    naiveInputTokens,
    naiveOutputTokens,
  );

  const savings = Math.max(0, naiveCost - actualCost);
  const savingsPercent =
    naiveCost > 0 ? Number(((savings / naiveCost) * 100).toFixed(2)) : 0;

  let savingsSource: SavingsResult['savingsSource'] = null;
  if (savings > 0) {
    if (context?.cacheType === 'exact') {
      savingsSource = 'exact_cache';
    } else if (context?.cacheType === 'semantic') {
      savingsSource = 'semantic_cache';
    } else if (context?.modelUsed && context.modelUsed !== env.NAIVE_COST_MODEL) {
      savingsSource = 'routing';
    } else if ((context?.tokenReduction ?? 0) > 0) {
      savingsSource = 'prompt_optimization';
    }
  }

  return {
    naiveCost: Number(naiveCost.toFixed(8)),
    optimizedCost: Number(actualCost.toFixed(8)),
    savings: Number(savings.toFixed(8)),
    savingsPercent,
    savingsSource,
  };
}

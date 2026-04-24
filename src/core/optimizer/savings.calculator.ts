/**
 * Savings Calculator
 *
 * Computes how much money the optimizer saved vs a naive approach.
 *
 * Naive approach = always calling the most expensive configured model (gpt-4o by default)
 * with the ORIGINAL (unoptimized) prompt and no caching.
 *
 * This makes the value of the optimizer demonstrably measurable.
 */
import { calculateActualCost } from './cost.predictor';
import { env } from '../../config/env';

interface SavingsResult {
  naiveCost: number;
  optimizedCost: number;
  savings: number;
  savingsPercent: number;
}

/**
 * Calculates cost savings vs naive (always-premium, no-optimization) approach.
 *
 * @param originalPrompt   - The raw, unoptimized prompt
 * @param actualModel      - The model actually used
 * @param actualTokensIn   - Real input token count
 * @param actualTokensOut  - Real output token count
 * @param actualCost       - Real cost paid
 * @param cached           - If true, actual cost was $0
 */
export function calculateSavings(
  originalPrompt: string,
  _actualTokensIn: number,
  _actualTokensOut: number,
  actualCost: number,
): SavingsResult {
  // Estimate what a naive call to the premium model would have cost
  // using the original (longer) prompt token count
  const naiveInputTokens = Math.ceil(originalPrompt.length / 4);
  const naiveOutputTokens = Math.ceil(naiveInputTokens * 0.5);

  const naiveCost = calculateActualCost(
    env.NAIVE_COST_MODEL,
    naiveInputTokens,
    naiveOutputTokens,
  );

  const savings = Math.max(0, naiveCost - actualCost);
  const savingsPercent =
    naiveCost > 0 ? Number(((savings / naiveCost) * 100).toFixed(2)) : 0;

  return {
    naiveCost: Number(naiveCost.toFixed(8)),
    optimizedCost: Number(actualCost.toFixed(8)),
    savings: Number(savings.toFixed(8)),
    savingsPercent,
  };
}

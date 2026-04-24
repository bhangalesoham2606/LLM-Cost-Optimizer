/**
 * Cost Predictor
 *
 * Pre-execution cost estimation using current provider pricing tables.
 * Helps users understand expected costs before the actual API call.
 */
import type { CostPrediction } from '../../types/request.types';

// ─── Pricing Table ───────────────────────────────────────────────────────────
// Prices in USD per 1,000 tokens (as of 2025 — update as needed)

interface PricingEntry {
  inputPer1K: number;   // $ per 1000 input tokens
  outputPer1K: number;  // $ per 1000 output tokens
}

const PRICING_TABLE: Record<string, PricingEntry> = {
  // OpenAI
  'gpt-3.5-turbo':         { inputPer1K: 0.0005,  outputPer1K: 0.0015  },
  'gpt-4o-mini':           { inputPer1K: 0.00015, outputPer1K: 0.0006  },
  'gpt-4o':                { inputPer1K: 0.005,   outputPer1K: 0.015   },
  'gpt-4-turbo':           { inputPer1K: 0.01,    outputPer1K: 0.03    },

  // Anthropic Claude
  'claude-haiku-3-5-latest': { inputPer1K: 0.0008, outputPer1K: 0.004  },
  'claude-sonnet-4-5':       { inputPer1K: 0.003,  outputPer1K: 0.015  },
  'claude-opus-4-5':         { inputPer1K: 0.015,  outputPer1K: 0.075  },

  // OpenRouter (Free Tier)
  'google/gemma-3-12b-it:free': { inputPer1K: 0, outputPer1K: 0 },
  'meta-llama/llama-3.3-70b-instruct:free': { inputPer1K: 0, outputPer1K: 0 },
  'nousresearch/hermes-3-llama-3.1-405b:free': { inputPer1K: 0, outputPer1K: 0 },

  // Groq
  'llama-3.1-8b-instant': { inputPer1K: 0.00005, outputPer1K: 0.00008 },
  'llama-3.3-70b-versatile': { inputPer1K: 0.00059, outputPer1K: 0.00079 },
  'mixtral-8x7b-32768': { inputPer1K: 0.00024, outputPer1K: 0.00024 },
};

// Assumed output-to-input ratio for prediction (conservative estimate)
const OUTPUT_TOKEN_MULTIPLIER = 0.5;

// ─── Predictor ───────────────────────────────────────────────────────────────

/**
 * Estimates the cost of an API call before execution.
 *
 * @param prompt - The optimized prompt text
 * @param model  - The selected model name
 * @returns Cost prediction including token estimates and USD cost
 */
export function predictCost(prompt: string, model: string): CostPrediction {
  const pricing = PRICING_TABLE[model];

  if (!pricing) {
    // Fallback: use mid-range pricing for unknown models
    const fallback: PricingEntry = { inputPer1K: 0.001, outputPer1K: 0.003 };
    return computePrediction(prompt, model, fallback);
  }

  return computePrediction(prompt, model, pricing);
}

function computePrediction(
  prompt: string,
  _model: string,
  pricing: PricingEntry,
): CostPrediction {
  // Estimate input tokens (4 chars ≈ 1 token)
  const estimatedInputTokens = Math.ceil(prompt.length / 4);

  // Estimate output tokens based on historical ratio
  const estimatedOutputTokens = Math.ceil(
    estimatedInputTokens * OUTPUT_TOKEN_MULTIPLIER,
  );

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

/**
 * Calculates actual cost from real token usage returned by the provider.
 */
export function calculateActualCost(
  model: string,
  tokensInput: number,
  tokensOutput: number,
): number {
  const pricing = PRICING_TABLE[model] ?? { inputPer1K: 0.001, outputPer1K: 0.003 };

  const cost =
    (tokensInput / 1000) * pricing.inputPer1K +
    (tokensOutput / 1000) * pricing.outputPer1K;

  return Number(cost.toFixed(8));
}

/**
 * Returns the cost savings compared to cheapest model.
 */
export function calculateSavings(
  actualCost: number,
  tokensInput: number,
  tokensOutput: number,
): number {
  const cheapestModel = 'gpt-3.5-turbo';
  const cheapestCost = calculateActualCost(cheapestModel, tokensInput, tokensOutput);
  return Math.max(0, Number((cheapestCost - actualCost).toFixed(8)));
}

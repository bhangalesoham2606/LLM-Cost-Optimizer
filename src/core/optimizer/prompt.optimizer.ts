/**
 * Prompt Optimizer
 *
 * Cleans and compresses prompts before sending to LLMs.
 * Designed as an extensible pipeline — each stage is a pure function
 * that can be added, removed, or replaced independently.
 *
 * Returns step-by-step optimization data for debug mode.
 */
import type { OptimizedPrompt, OptimizationStep } from '../../types/request.types';

// ─── Pipeline Stage Interface ────────────────────────────────────────────────

interface PipelineStage {
  name: string;
  fn: (prompt: string) => string;
}

// ─── Individual Optimization Stages ─────────────────────────────────────────

function normalizeWhitespace(prompt: string): string {
  return prompt
    .replace(/\t/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function removeFiller(prompt: string): string {
  const fillerPatterns = [
    /\bplease\s+kindly\b/gi,
    /\bif\s+you\s+don't\s+mind\b/gi,
    /\bI\s+was\s+wondering\s+if\s+you\s+could\b/gi,
    /\bcan\s+you\s+please\b/gi,
    /\bwould\s+you\s+be\s+so\s+kind\s+as\s+to\b/gi,
    /\bI\s+would\s+appreciate\s+it\s+if\b/gi,
  ];

  let result = prompt;
  for (const pattern of fillerPatterns) {
    result = result.replace(pattern, '');
  }

  return result.replace(/[ ]{2,}/g, ' ').trim();
}

function deduplicateSentences(prompt: string): string {
  const sentences = prompt.split(/(?<=[.!?])\s+/);
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const sentence of sentences) {
    const normalized = sentence.toLowerCase().trim();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      unique.push(sentence);
    }
  }

  return unique.join(' ');
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ─── Pipeline Definition ─────────────────────────────────────────────────────

const PIPELINE: PipelineStage[] = [
  { name: 'normalize_whitespace', fn: normalizeWhitespace },
  { name: 'remove_filler_phrases', fn: removeFiller },
  { name: 'deduplicate_sentences', fn: deduplicateSentences },
  { name: 'final_cleanup', fn: normalizeWhitespace },
];

// ─── Pipeline Executor ───────────────────────────────────────────────────────

/**
 * Runs the prompt through the full optimization pipeline.
 * Returns the optimized prompt and per-stage step data for debug mode.
 */
export function optimizePrompt(original: string): OptimizedPrompt {
  if (!original || original.trim().length === 0) {
    throw new Error('Prompt cannot be empty');
  }

  const steps: OptimizationStep[] = [];
  let current = original;

  for (const stage of PIPELINE) {
    const before = current;
    const after = stage.fn(current);
    const tokensSaved = Math.max(0, estimateTokens(before) - estimateTokens(after));

    // Only record steps that actually changed something
    if (before !== after) {
      steps.push({
        stage: stage.name,
        before,
        after,
        tokensSaved,
      });
    }

    current = after;
  }

  const originalTokens = estimateTokens(original);
  const optimizedTokens = estimateTokens(current);

  return {
    original,
    optimized: current,
    tokenReduction: Math.max(0, originalTokens - optimizedTokens),
    steps,
  };
}

/**
 * Prompt Optimizer
 *
 * Multi-stage prompt optimization pipeline that trims redundant whitespace,
 * strips polite filler phrases, and deduplicates exact repeated sentences while
 * preserving fenced code blocks, constraints, and structured formatting.
 */
import type { OptimizedPrompt, OptimizationStep } from '../../types/request.types';

const CODE_BLOCK_REGEX = /```[\s\S]*?```/g;

function extractCodeBlocks(input: string): { text: string; blocks: string[] } {
  const blocks: string[] = [];
  const text = input.replace(CODE_BLOCK_REGEX, (match) => {
    const token = `__CODE_BLOCK_${blocks.length}__`;
    blocks.push(match);
    return token;
  });
  return { text, blocks };
}

function restoreCodeBlocks(input: string, blocks: string[]): string {
  return input.replace(/__CODE_BLOCK_(\d+)__/g, (_, idx) => blocks[Number(idx)] ?? '');
}

function normalizeWhitespace(prompt: string): string {
  const { text, blocks } = extractCodeBlocks(prompt);
  const cleaned = text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return restoreCodeBlocks(cleaned, blocks);
}

function removeFiller(prompt: string): string {
  const { text, blocks } = extractCodeBlocks(prompt);
  const fillerPatterns = [
    /\bplease\s+kindly\b/gi,
    /\bif\s+you\s+don't\s+mind\b/gi,
    /\bI\s+was\s+wondering\s+if\s+you\s+could\b/gi,
    /\bcan\s+you\s+please\b/gi,
    /\bcould\s+you\s+please\b/gi,
    /\bwould\s+you\s+be\s+so\s+kind\s+as\s+to\b/gi,
    /\bI\s+would\s+appreciate\s+it\s+if\s+you\s+could\b/gi,
    /\bI\s+would\s+appreciate\s+it\s+if\b/gi,
  ];

  let result = text;
  for (const pattern of fillerPatterns) {
    result = result.replace(pattern, '');
  }

  result = result.replace(/[ ]{2,}/g, ' ').replace(/^[,\s]+/, '').trim();
  return restoreCodeBlocks(result, blocks);
}

function deduplicateSentences(prompt: string): string {
  const { text, blocks } = extractCodeBlocks(prompt);
  const lines = text.split('\n');
  const seen = new Set<string>();
  const cleanedLines: string[] = [];

  for (const line of lines) {
    if (line.trim() === '') {
      cleanedLines.push('');
      continue;
    }

    // Preserve structured markdown/list lines and placeholders
    if (/^\s*([-*+]|\d+\.|#|__CODE_BLOCK_\d+__)/.test(line)) {
      cleanedLines.push(line);
      continue;
    }

    const sentences = line.split(/(?<=[.!?])\s+/);
    const uniqueSentences: string[] = [];

    for (const sentence of sentences) {
      const normalized = sentence.toLowerCase().replace(/[.!?]+$/, '').trim();
      if (!normalized) continue;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        uniqueSentences.push(sentence);
      }
    }

    if (uniqueSentences.length > 0) {
      cleanedLines.push(uniqueSentences.join(' '));
    }
  }

  return restoreCodeBlocks(cleanedLines.join('\n'), blocks);
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

interface PipelineStage {
  name: string;
  fn: (prompt: string) => string;
}

const PIPELINE: PipelineStage[] = [
  { name: 'normalize_whitespace', fn: normalizeWhitespace },
  { name: 'remove_filler_phrases', fn: removeFiller },
  { name: 'deduplicate_sentences', fn: deduplicateSentences },
  { name: 'final_cleanup', fn: normalizeWhitespace },
];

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

  // Never allow optimization to strip the entire prompt to empty
  if (current.trim().length === 0) {
    current = original.trim();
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

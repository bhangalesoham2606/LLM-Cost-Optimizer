/**
 * Request module — type guards and helpers for request objects.
 */
import type { Priority } from '../../types/request.types';

export function isValidPriority(value: unknown): value is Priority {
  return value === 'low' || value === 'medium' || value === 'high';
}

export function sanitizePrompt(prompt: string): string {
  return prompt.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

export function isPromptTooLong(prompt: string, maxChars = 32_000): boolean {
  return prompt.length > maxChars;
}

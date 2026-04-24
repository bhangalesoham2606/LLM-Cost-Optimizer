/**
 * Analytics module — aggregation helpers used across the system.
 */

export function computePercentage(part: number, total: number): number {
  if (total === 0) return 0;
  return Number(((part / total) * 100).toFixed(2));
}

export function formatCostUSD(cost: number): string {
  return `$${cost.toFixed(6)}`;
}

export function roundToDecimalPlaces(value: number, places: number): number {
  const factor = Math.pow(10, places);
  return Math.round(value * factor) / factor;
}

/**
 * Provider Health & Circuit Breaker Service
 *
 * Tracks per-provider runtime health, rolling average latency, consecutive
 * failure counts, and cooldown windows (open / half-open / closed circuits).
 */
import type { ProviderName } from '../../types/request.types';

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface ProviderHealthMetrics {
  provider: ProviderName;
  circuitState: CircuitState;
  consecutiveFailures: number;
  cooldownUntil: string | null;
  totalCalls: number;
  successfulCalls: number;
  failedCalls: number;
  avgLatencyMs: number;
  lastError: string | null;
  lastCheckedAt: string | null;
}

const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 60_000;

interface InternalProviderState {
  consecutiveFailures: number;
  cooldownUntilMs: number | null;
  totalCalls: number;
  successfulCalls: number;
  failedCalls: number;
  totalLatencyMs: number;
  lastError: string | null;
  lastCheckedAt: string | null;
}

const ALL_PROVIDERS: ProviderName[] = ['openai', 'claude', 'openrouter', 'groq'];

class ProviderHealthService {
  private states = new Map<ProviderName, InternalProviderState>();

  constructor() {
    for (const provider of ALL_PROVIDERS) {
      this.states.set(provider, {
        consecutiveFailures: 0,
        cooldownUntilMs: null,
        totalCalls: 0,
        successfulCalls: 0,
        failedCalls: 0,
        totalLatencyMs: 0,
        lastError: null,
        lastCheckedAt: null,
      });
    }
  }

  private getOrCreate(provider: ProviderName): InternalProviderState {
    let state = this.states.get(provider);
    if (!state) {
      state = {
        consecutiveFailures: 0,
        cooldownUntilMs: null,
        totalCalls: 0,
        successfulCalls: 0,
        failedCalls: 0,
        totalLatencyMs: 0,
        lastError: null,
        lastCheckedAt: null,
      };
      this.states.set(provider, state);
    }
    return state;
  }

  getCircuitState(provider: ProviderName): CircuitState {
    const state = this.getOrCreate(provider);
    if (state.cooldownUntilMs === null) return 'closed';
    if (Date.now() < state.cooldownUntilMs) return 'open';
    return 'half_open';
  }

  isHealthy(provider: ProviderName): boolean {
    return this.getCircuitState(provider) !== 'open';
  }

  getAvgLatencyMs(provider: ProviderName): number {
    const state = this.getOrCreate(provider);
    if (state.successfulCalls === 0) {
      // Baseline latency prior before live samples exist
      switch (provider) {
        case 'groq':
          return 250;
        case 'openai':
          return 650;
        case 'claude':
          return 750;
        case 'openrouter':
          return 900;
      }
    }
    return Math.round(state.totalLatencyMs / state.successfulCalls);
  }

  recordSuccess(provider: ProviderName, latencyMs: number): void {
    const state = this.getOrCreate(provider);
    state.consecutiveFailures = 0;
    state.cooldownUntilMs = null;
    state.totalCalls += 1;
    state.successfulCalls += 1;
    state.totalLatencyMs += Math.max(1, latencyMs);
    state.lastError = null;
    state.lastCheckedAt = new Date().toISOString();
  }

  recordFailure(provider: ProviderName, errorMessage: string): void {
    const state = this.getOrCreate(provider);
    state.consecutiveFailures += 1;
    state.totalCalls += 1;
    state.failedCalls += 1;
    state.lastError = errorMessage;
    state.lastCheckedAt = new Date().toISOString();

    if (state.consecutiveFailures >= FAILURE_THRESHOLD) {
      state.cooldownUntilMs = Date.now() + COOLDOWN_MS;
    }
  }

  resetCircuit(provider: ProviderName): void {
    const state = this.getOrCreate(provider);
    state.consecutiveFailures = 0;
    state.cooldownUntilMs = null;
    state.lastError = null;
  }

  getSnapshot(provider: ProviderName): ProviderHealthMetrics {
    const state = this.getOrCreate(provider);
    const circuitState = this.getCircuitState(provider);
    return {
      provider,
      circuitState,
      consecutiveFailures: state.consecutiveFailures,
      cooldownUntil: state.cooldownUntilMs ? new Date(state.cooldownUntilMs).toISOString() : null,
      totalCalls: state.totalCalls,
      successfulCalls: state.successfulCalls,
      failedCalls: state.failedCalls,
      avgLatencyMs: state.successfulCalls > 0 ? Math.round(state.totalLatencyMs / state.successfulCalls) : 0,
      lastError: state.lastError,
      lastCheckedAt: state.lastCheckedAt,
    };
  }

  getAllSnapshots(): ProviderHealthMetrics[] {
    return ALL_PROVIDERS.map((p) => this.getSnapshot(p));
  }
}

export const providerHealthService = new ProviderHealthService();

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { hashApiKey, getApiKeyPrefix } from '../../src/utils/hash';
import crypto from 'crypto';

// ─── Deterministic In-Memory Backing Store for Fastify Integration Tests ──────
const store = vi.hoisted(() => {
  const userAId = 'user_a_123';
  const userBId = 'user_b_456';
  const rawKeyA = 'llmopt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const rawKeyB = 'llmopt_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

  const users = new Map<string, any>([
    [userAId, { id: userAId, email: 'a@example.com', name: 'User A', role: 'developer', apiKey: rawKeyA, createdAt: new Date() }],
    [userBId, { id: userBId, email: 'b@example.com', name: 'User B', role: 'developer', apiKey: rawKeyB, createdAt: new Date() }],
  ]);

  const apiKeys = new Map<string, any>([
    ['key_a', { id: 'key_a', userId: userAId, name: 'Default A', keyHash: '', keyPrefix: 'llmopt_aaaa...aaaa', permissions: ['generate', 'analytics', 'cache', 'budgets', 'keys'], rateLimit: null, monthlyQuotaUsd: null, totalSpendUsd: 0, requestCount: 0, lastUsedAt: null, revokedAt: null, createdAt: new Date() }],
    ['key_b', { id: 'key_b', userId: userBId, name: 'Default B', keyHash: '', keyPrefix: 'llmopt_bbbb...bbbb', permissions: ['generate', 'analytics', 'cache', 'budgets', 'keys'], rateLimit: null, monthlyQuotaUsd: null, totalSpendUsd: 0, requestCount: 0, lastUsedAt: null, revokedAt: null, createdAt: new Date() }],
  ]);

  const requests: any[] = [];
  const budgets: any[] = [];
  const budgetAlerts: any[] = [];
  const redisMap = new Map<string, string>();
  let optimizerConfig = {
    id: 'default',
    exactCacheEnabled: true,
    semanticCacheEnabled: false,
    cacheTtlSeconds: 3600,
    semanticTtlSeconds: 86400,
    similarityThreshold: 0.85,
    defaultStrategy: 'balanced',
    disabledProviders: [] as string[],
    updatedAt: new Date(),
  };

  return { userAId, userBId, rawKeyA, rawKeyB, users, apiKeys, requests, budgets, budgetAlerts, redisMap, optimizerConfig };
});

// Initialize key hashes before app starts
store.apiKeys.get('key_a').keyHash = hashApiKey(store.rawKeyA);
store.apiKeys.get('key_b').keyHash = hashApiKey(store.rawKeyB);

vi.mock('../../src/config/db', () => ({
  connectDatabase: vi.fn(async () => {}),
  disconnectDatabase: vi.fn(async () => {}),
  prisma: {
    $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
    user: {
      findUnique: vi.fn(async ({ where }: any) => {
        if (where.id) return store.users.get(where.id) ?? null;
        if (where.apiKey) {
          for (const u of store.users.values()) {
            if (u.apiKey === where.apiKey) return u;
          }
        }
        return null;
      }),
    },
    apiKey: {
      findUnique: vi.fn(async ({ where }: any) => {
        for (const k of store.apiKeys.values()) {
          if ((where.keyHash && k.keyHash === where.keyHash) || (where.id && k.id === where.id)) {
            return { ...k, user: store.users.get(k.userId) };
          }
        }
        return null;
      }),
      findMany: vi.fn(async ({ where }: any) =>
        Array.from(store.apiKeys.values()).filter((k) => !where?.userId || k.userId === where.userId),
      ),
      create: vi.fn(async ({ data }: any) => {
        const id = `key_${crypto.randomBytes(4).toString('hex')}`;
        const row = { id, totalSpendUsd: 0, requestCount: 0, lastUsedAt: null, revokedAt: null, createdAt: new Date(), ...data };
        store.apiKeys.set(id, row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const k = store.apiKeys.get(where.id);
        if (!k) return null;
        if (data.lastUsedAt) k.lastUsedAt = data.lastUsedAt;
        if (data.requestCount?.increment) k.requestCount += data.requestCount.increment;
        if (data.totalSpendUsd?.increment) k.totalSpendUsd += data.totalSpendUsd.increment;
        return k;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const k of store.apiKeys.values()) {
          if (k.id === where.id && k.userId === where.userId && k.revokedAt === null) {
            k.revokedAt = data.revokedAt;
            count++;
          }
        }
        return { count };
      }),
    },
    request: {
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `req_${store.requests.length + 1}`, createdAt: new Date(), ...data };
        store.requests.push(row);
        return row;
      }),
      count: vi.fn(async ({ where }: any) =>
        store.requests.filter((r) => (!where?.userId || r.userId === where.userId) && (!where?.cacheType || r.cacheType === where.cacheType)).length,
      ),
      findMany: vi.fn(async ({ where }: any) =>
        store.requests.filter((r) => !where?.userId || r.userId === where.userId),
      ),
      findFirst: vi.fn(async ({ where }: any) =>
        store.requests.find((r) => r.id === where.id && (!where.userId || r.userId === where.userId)) ?? null,
      ),
      aggregate: vi.fn(async ({ where }: any) => {
        const rows = store.requests.filter(
          (r) =>
            (!where?.userId || r.userId === where.userId) &&
            (!where?.status || r.status === where.status) &&
            (!where?.cacheType || r.cacheType === where.cacheType),
        );
        const sum = (field: string) => rows.reduce((a, b) => a + Number(b[field] ?? 0), 0);
        return {
          _count: { id: rows.length },
          _sum: {
            cost: sum('cost'),
            tokensTotal: sum('tokensTotal'),
            tokensInput: sum('tokensInput'),
            tokensOutput: sum('tokensOutput'),
            estimatedCost: sum('estimatedCost'),
            savings: sum('savings'),
            naiveCost: sum('naiveCost'),
          },
          _avg: {
            cost: rows.length ? sum('cost') / rows.length : 0,
            latencyMs: rows.length ? sum('latencyMs') / rows.length : 0,
            savings: rows.length ? sum('savings') / rows.length : 0,
          },
        };
      }),
      groupBy: vi.fn(async () => []),
    },
    $queryRaw: vi.fn(async () => []),
    budget: {
      findMany: vi.fn(async ({ where }: any) =>
        store.budgets.filter(
          (b) =>
            (!where?.userId || b.userId === where.userId) &&
            (where?.active === undefined || b.active === where.active) &&
            (where?.enforceHardLimit === undefined || b.enforceHardLimit === where.enforceHardLimit),
        ),
      ),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `bd_${store.budgets.length + 1}`, active: true, createdAt: new Date(), updatedAt: new Date(), ...data };
        store.budgets.push(row);
        return row;
      }),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    budgetAlert: {
      findMany: vi.fn(async () => store.budgetAlerts),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `ba_${store.budgetAlerts.length + 1}`, acknowledged: false, createdAt: new Date(), ...data };
        store.budgetAlerts.push(row);
        return row;
      }),
    },
    semanticCache: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      aggregate: vi.fn(async () => ({ _sum: { hitCount: 0 } })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    optimizerConfig: {
      findUnique: vi.fn(async () => store.optimizerConfig),
      upsert: vi.fn(async ({ update }: any) => {
        store.optimizerConfig = { ...store.optimizerConfig, ...update, updatedAt: new Date() };
        return store.optimizerConfig;
      }),
    },
  },
}));

vi.mock('../../src/cache/cache.service', () => ({
  cacheService: {
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    ping: vi.fn(async () => true),
    get: vi.fn(async (hash: string) => {
      const raw = store.redisMap.get(hash);
      return raw ? JSON.parse(raw) : null;
    }),
    set: vi.fn(async (hash: string, entry: unknown) => {
      store.redisMap.set(hash, JSON.stringify(entry));
    }),
    invalidateForUser: vi.fn(async (hash: string) => store.redisMap.delete(hash)),
    listEntries: vi.fn(async () => []),
    clearEntries: vi.fn(async () => {
      const size = store.redisMap.size;
      store.redisMap.clear();
      return size;
    }),
    getMemoryStats: vi.fn(async () => ({ connected: true, totalKeys: store.redisMap.size, memoryUsedBytes: 1024, memoryHuman: '1 KB' })),
  },
}));

vi.mock('../../src/core/optimizer/model.router', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    getRegisteredProviders: vi.fn(() => ['openrouter', 'groq']),
    isProviderConfigured: vi.fn((p: string) => p === 'openrouter' || p === 'groq'),
    routeToProviderWithMeta: vi.fn(async (req: any) => ({
      response: {
        content: `Mocked response for: ${req.prompt}`,
        tokensInput: 12,
        tokensOutput: 24,
        tokensTotal: 36,
        model: req.model,
        retryCount: 0,
        providerLatencyMs: 42,
      },
      actualProvider: 'openrouter',
      fallbackUsed: false,
    })),
  };
});

import { buildApp } from '../../src/app';

describe('API & Gateway Integration Tests', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves /, /dashboard, /health, /docs/json (Swagger), and static landing/dashboard assets', async () => {
    const landing = await app.inject({ method: 'GET', url: '/' });
    expect(landing.statusCode).toBe(200);
    expect(landing.headers['content-type']).toContain('text/html');
    expect(landing.body).toContain('AI INFRASTRUCTURE / COST INTELLIGENCE');

    const landingCss = await app.inject({ method: 'GET', url: '/dashboard/landing.css' });
    expect(landingCss.statusCode).toBe(200);

    const landingJs = await app.inject({ method: 'GET', url: '/dashboard/landing.js' });
    expect(landingJs.statusCode).toBe(200);

    const favicon = await app.inject({ method: 'GET', url: '/dashboard/favicon.svg' });
    expect(favicon.statusCode).toBe(200);

    const dashRedirect = await app.inject({ method: 'GET', url: '/dashboard' });
    expect(dashRedirect.statusCode).toBe(302);
    expect(dashRedirect.headers.location).toBe('/dashboard/index.html');

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().services.postgres).toBe('connected');
    expect(health.json().services.redis).toBe('connected');

    const docs = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(docs.statusCode).toBe(200);
    expect(docs.json().openapi).toBeDefined();

    const ui = await app.inject({ method: 'GET', url: '/dashboard/index.html' });
    expect(ui.statusCode).toBe(200);
    expect(ui.body).toContain('LLM Cost Optimizer');
  });

  it('rejects missing/invalid API keys (401) and empty prompts (400)', async () => {
    const noKey = await app.inject({ method: 'GET', url: '/api/v1/analytics' });
    expect(noKey.statusCode).toBe(401);

    const badKey = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics',
      headers: { 'x-api-key': 'llmopt_invalid' },
    });
    expect(badKey.statusCode).toBe(401);

    const emptyPrompt = await app.inject({
      method: 'POST',
      url: '/api/v1/generate',
      headers: { 'x-api-key': store.rawKeyA },
      payload: { prompt: '' },
    });
    expect(emptyPrompt.statusCode).toBe(400);
  });

  it('executes generate, hits exact cache on repeat for same user, and isolates cache from other users', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/generate',
      headers: { 'x-api-key': store.rawKeyA },
      payload: { prompt: 'Explain database indexing cleanly', priority: 'medium', debug: true },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().cached).toBe(false);
    expect(first.json().routingDecision).toBeDefined();

    const secondSameUser = await app.inject({
      method: 'POST',
      url: '/api/v1/generate',
      headers: { 'x-api-key': store.rawKeyA },
      payload: { prompt: 'Explain database indexing cleanly', priority: 'medium' },
    });
    expect(secondSameUser.statusCode).toBe(200);
    expect(secondSameUser.json().cached).toBe(true);
    expect(secondSameUser.json().cacheType).toBe('exact');

    // Different user must NOT receive User A's cached response
    const otherUser = await app.inject({
      method: 'POST',
      url: '/api/v1/generate',
      headers: { 'x-api-key': store.rawKeyB },
      payload: { prompt: 'Explain database indexing cleanly', priority: 'medium' },
    });
    expect(otherUser.statusCode).toBe(200);
    expect(otherUser.json().cached).toBe(false);
  });

  it('supports prompt optimization preview and explorer/analytics/cache/routing/providers endpoints', async () => {
    const preview = await app.inject({
      method: 'POST',
      url: '/api/v1/optimize/preview',
      headers: { 'x-api-key': store.rawKeyA },
      payload: { prompt: 'Can you please explain Redis? Explain Redis?' },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().tokenReduction).toBeGreaterThan(0);

    const explorer = await app.inject({
      method: 'GET',
      url: '/api/v1/requests',
      headers: { 'x-api-key': store.rawKeyA },
    });
    expect(explorer.statusCode).toBe(200);
    expect(explorer.json().items.length).toBeGreaterThan(0);

    const detail = await app.inject({
      method: 'GET',
      url: `/api/v1/requests/${explorer.json().items[0].id}`,
      headers: { 'x-api-key': store.rawKeyA },
    });
    expect(detail.statusCode).toBe(200);

    // Cross-tenant detail access must fail with 404
    const crossTenant = await app.inject({
      method: 'GET',
      url: `/api/v1/requests/${explorer.json().items[0].id}`,
      headers: { 'x-api-key': store.rawKeyB },
    });
    expect(crossTenant.statusCode).toBe(404);

    const analytics = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics?days=30',
      headers: { 'x-api-key': store.rawKeyA },
    });
    expect(analytics.statusCode).toBe(200);
    expect(analytics.json()).toHaveProperty('savingsBreakdown');

    const providers = await app.inject({
      method: 'GET',
      url: '/api/v1/providers',
      headers: { 'x-api-key': store.rawKeyA },
    });
    expect(providers.statusCode).toBe(200);
    expect(providers.json().providers).toHaveLength(4);
  });

  it('creates and revokes API keys without leaking secrets', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/keys',
      headers: { 'x-api-key': store.rawKeyA },
      payload: { name: 'Ephemeral CI Key', permissions: ['generate'] },
    });
    expect(createRes.statusCode).toBe(201);
    const { key, rawKey } = createRes.json();
    expect(rawKey).toMatch(/^llmopt_/);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/keys',
      headers: { 'x-api-key': store.rawKeyA },
    });
    expect(JSON.stringify(listRes.json())).not.toContain(rawKey);

    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/keys/${key.id}`,
      headers: { 'x-api-key': store.rawKeyA },
    });
    expect(revokeRes.statusCode).toBe(200);

    const useRevoked = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics',
      headers: { 'x-api-key': rawKey },
    });
    expect(useRevoked.statusCode).toBe(401);
  });

  it('enforces hard budget spending limits with HTTP 402 BUDGET_EXCEEDED', async () => {
    store.requests.push({
      id: 'req_spend_seed',
      userId: store.userAId,
      model: 'gpt-4o',
      provider: 'openai',
      status: 'success',
      cost: 2.5,
      estimatedCost: 2.5,
      naiveCost: 2.5,
      savings: 0,
      tokensInput: 100,
      tokensOutput: 100,
      tokensTotal: 200,
      latencyMs: 50,
      cached: false,
      createdAt: new Date(),
    });

    const createBudget = await app.inject({
      method: 'POST',
      url: '/api/v1/budgets',
      headers: { 'x-api-key': store.rawKeyA },
      payload: { name: 'Hard Cap', period: 'monthly', limitUsd: 1.0, enforceHardLimit: true },
    });
    expect(createBudget.statusCode).toBe(201);

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/v1/generate',
      headers: { 'x-api-key': store.rawKeyA },
      payload: { prompt: 'Blocked request' },
    });
    expect(blocked.statusCode).toBe(402);
    expect(blocked.json().error).toBe('BUDGET_EXCEEDED');
  });
});

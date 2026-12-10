/**
 * Platform Management Routes
 *
 * Covers API Keys, Cache Management, Provider Management, Model Routing Config,
 * and Budget Management + Alerts.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth.middleware';
import { prisma } from '../config/db';
import { generateSecureToken, getApiKeyPrefix, hashApiKey } from '../utils/hash';
import { cacheService } from '../cache/cache.service';
import { semanticCacheService } from '../cache/semantic.cache.service';
import { configService } from '../services/config.service';
import { budgetService } from '../services/budget.service';
import { analyticsService } from '../services/analytics.service';
import { MODEL_REGISTRY } from '../core/optimizer/model.selector';
import { PRICING_TABLE, PRICING_VERSION } from '../core/optimizer/cost.predictor';
import {
  getProviderSupportedModels,
  isProviderConfigured,
  testProviderConnectivity,
} from '../core/optimizer/model.router';
import { providerHealthService } from '../core/optimizer/providerHealth.service';
import type { ProviderName } from '../types/request.types';

const ALL_PROVIDERS: ProviderName[] = ['openai', 'claude', 'openrouter', 'groq'];

export async function platformRoutes(app: FastifyInstance): Promise<void> {
  // ── Account / WhoAmI ──────────────────────────────────────────────────────
  app.get('/account', { preHandler: [authMiddleware] }, async (request, reply) => {
    const auth = request.authenticatedUser!;
    const user = await prisma.user.findUnique({
      where: { id: auth.id },
      select: { id: true, email: true, name: true, role: true, createdAt: true },
    });
    reply.code(200).send({
      user,
      permissions: auth.permissions,
      apiKeyId: auth.apiKeyId ?? null,
    });
  });

  // ── API Key Management ────────────────────────────────────────────────────
  app.get(
    '/keys',
    { preHandler: [authMiddleware], schema: { tags: ['keys'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const keys = await prisma.apiKey.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          permissions: true,
          rateLimit: true,
          monthlyQuotaUsd: true,
          totalSpendUsd: true,
          requestCount: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      });
      reply.code(200).send({ keys });
    },
  );

  const createKeySchema = z.object({
    name: z.string().min(1).max(64),
    permissions: z
      .array(z.enum(['generate', 'analytics', 'cache', 'budgets', 'keys']))
      .min(1)
      .default(['generate', 'analytics', 'cache']),
    rateLimit: z.number().int().positive().nullable().optional(),
    monthlyQuotaUsd: z.number().positive().nullable().optional(),
  });

  app.post(
    '/keys',
    { preHandler: [authMiddleware], schema: { tags: ['keys'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const parsed = createKeySchema.safeParse(request.body);
      if (!parsed.success) {
        reply.code(400).send({
          error: 'VALIDATION_ERROR',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const rawKey = `llmopt_${generateSecureToken(24)}`;
      const keyHash = hashApiKey(rawKey);
      const keyPrefix = getApiKeyPrefix(rawKey);

      const created = await prisma.apiKey.create({
        data: {
          userId,
          name: parsed.data.name,
          keyHash,
          keyPrefix,
          permissions: parsed.data.permissions,
          rateLimit: parsed.data.rateLimit ?? null,
          monthlyQuotaUsd: parsed.data.monthlyQuotaUsd ?? null,
        },
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          permissions: true,
          rateLimit: true,
          monthlyQuotaUsd: true,
          createdAt: true,
        },
      });

      // Raw key is returned once upon creation and never stored/returned again
      reply.code(201).send({ key: created, rawKey });
    },
  );

  app.delete(
    '/keys/:id',
    { preHandler: [authMiddleware], schema: { tags: ['keys'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const { id } = request.params as { id: string };

      if (id === request.authenticatedUser?.apiKeyId) {
        reply.code(400).send({
          error: 'CANNOT_REVOKE_ACTIVE_KEY',
          message: 'Switch to another API key before revoking the currently active key',
        });
        return;
      }

      const updated = await prisma.apiKey.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      if (updated.count === 0) {
        reply.code(404).send({ error: 'NOT_FOUND', message: 'Active API key not found' });
        return;
      }

      reply.code(200).send({ revoked: true, id });
    },
  );

  // ── Cache Management ──────────────────────────────────────────────────────
  app.get(
    '/cache',
    { preHandler: [authMiddleware], schema: { tags: ['cache'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const [config, exactEntries, semanticEntries, redisMemory, summary] = await Promise.all([
        configService.getConfig(),
        cacheService.listEntries(userId, 100),
        semanticCacheService.listEntries(userId, 100),
        cacheService.getMemoryStats(),
        analyticsService.getSummary({ userId }),
      ]);

      const misses = Math.max(0, summary.totalRequests - summary.cachedRequests);

      reply.code(200).send({
        config: {
          exactCacheEnabled: config.exactCacheEnabled,
          semanticCacheEnabled: config.semanticCacheEnabled,
          cacheTtlSeconds: config.cacheTtlSeconds,
          semanticTtlSeconds: config.semanticTtlSeconds,
          similarityThreshold: config.similarityThreshold,
        },
        stats: {
          totalEntries: exactEntries.length + semanticEntries.length,
          exactEntries: exactEntries.length,
          semanticEntries: semanticEntries.length,
          exactHits: summary.exactCacheHits,
          semanticHits: summary.semanticCacheHits,
          misses,
          hitRate: summary.cacheHitRate,
          estimatedSavingsUsd: Number(
            (summary.savingsBreakdown.exactCache + summary.savingsBreakdown.semanticCache).toFixed(6),
          ),
          redisConnected: redisMemory.connected,
          memoryHuman: redisMemory.memoryHuman,
        },
        entries: [...exactEntries, ...semanticEntries],
      });
    },
  );

  app.delete(
    '/cache/:id',
    { preHandler: [authMiddleware], schema: { tags: ['cache'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const { id } = request.params as { id: string };
      const { type } = (request.query as { type?: string }) ?? {};

      let deleted = false;
      if (type === 'semantic') {
        deleted = await semanticCacheService.deleteEntry(id, userId);
      } else if (type === 'exact') {
        deleted = await cacheService.invalidateForUser(id, userId);
      } else {
        deleted =
          (await cacheService.invalidateForUser(id, userId)) ||
          (await semanticCacheService.deleteEntry(id, userId));
      }

      if (!deleted) {
        reply.code(404).send({ error: 'NOT_FOUND', message: 'Cache entry not found' });
        return;
      }

      reply.code(200).send({ deleted: true, id });
    },
  );

  app.delete(
    '/cache',
    { preHandler: [authMiddleware], schema: { tags: ['cache'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const [exactCleared, semanticCleared] = await Promise.all([
        cacheService.clearEntries(userId),
        semanticCacheService.clearEntries(userId),
      ]);
      reply.code(200).send({ cleared: true, exactCleared, semanticCleared });
    },
  );

  const cacheConfigSchema = z.object({
    exactCacheEnabled: z.boolean().optional(),
    semanticCacheEnabled: z.boolean().optional(),
    cacheTtlSeconds: z.number().int().min(10).max(604800).optional(),
    semanticTtlSeconds: z.number().int().min(60).max(2592000).optional(),
    similarityThreshold: z.number().min(0.5).max(0.99).optional(),
  });

  app.patch(
    '/cache/config',
    { preHandler: [authMiddleware], schema: { tags: ['cache'] } },
    async (request, reply) => {
      const parsed = cacheConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.code(400).send({
          error: 'VALIDATION_ERROR',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const updated = await configService.updateConfig(parsed.data);
      reply.code(200).send({ config: updated });
    },
  );

  // ── Provider Management ───────────────────────────────────────────────────
  app.get(
    '/providers',
    { preHandler: [authMiddleware], schema: { tags: ['providers'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const [config, summary] = await Promise.all([
        configService.getConfig(),
        analyticsService.getSummary({ userId }),
      ]);

      const perfMap = new Map(summary.providerPerformance.map((p) => [p.provider, p]));

      const providers = ALL_PROVIDERS.map((name) => {
        const configured = isProviderConfigured(name);
        const disabled = config.disabledProviders.includes(name);
        const health = providerHealthService.getSnapshot(name);
        const perf = perfMap.get(name);
        const models = getProviderSupportedModels(name).length > 0
          ? getProviderSupportedModels(name)
          : MODEL_REGISTRY.filter((m) => m.provider === name).map((m) => m.model);

        return {
          name,
          configured,
          enabled: !disabled,
          status: !configured
            ? 'unconfigured'
            : disabled
              ? 'disabled'
              : health.circuitState === 'open'
                ? 'cooldown'
                : 'operational',
          circuitState: health.circuitState,
          consecutiveFailures: health.consecutiveFailures,
          cooldownUntil: health.cooldownUntil,
          lastError: health.lastError,
          lastCheckedAt: health.lastCheckedAt,
          models,
          requests: perf?.requests ?? 0,
          tokens: perf?.tokens ?? 0,
          totalCost: perf?.cost ?? 0,
          avgLatencyMs: perf?.avgLatencyMs || health.avgLatencyMs,
          successRate: perf?.successRate ?? 100,
        };
      });

      reply.code(200).send({ providers });
    },
  );

  app.post(
    '/providers/:name/test',
    { preHandler: [authMiddleware], schema: { tags: ['providers'] } },
    async (request, reply) => {
      const { name } = request.params as { name: string };
      if (!ALL_PROVIDERS.includes(name as ProviderName)) {
        reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Unknown provider' });
        return;
      }
      const result = await testProviderConnectivity(name as ProviderName);
      reply.code(200).send(result);
    },
  );

  app.patch(
    '/providers/:name/toggle',
    { preHandler: [authMiddleware], schema: { tags: ['providers'] } },
    async (request, reply) => {
      const { name } = request.params as { name: string };
      if (!ALL_PROVIDERS.includes(name as ProviderName)) {
        reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Unknown provider' });
        return;
      }

      const parsed = z.object({ enabled: z.boolean() }).safeParse(request.body);
      if (!parsed.success) {
        reply.code(400).send({ error: 'VALIDATION_ERROR' });
        return;
      }

      const config = await configService.getConfig();
      const set = new Set<ProviderName>(config.disabledProviders);
      if (parsed.data.enabled) {
        set.delete(name as ProviderName);
      } else {
        set.add(name as ProviderName);
      }

      const updated = await configService.updateConfig({
        disabledProviders: Array.from(set),
      });

      reply.code(200).send({
        provider: name,
        enabled: parsed.data.enabled,
        disabledProviders: updated.disabledProviders,
      });
    },
  );

  app.post(
    '/providers/:name/reset-circuit',
    { preHandler: [authMiddleware], schema: { tags: ['providers'] } },
    async (request, reply) => {
      const { name } = request.params as { name: string };
      if (!ALL_PROVIDERS.includes(name as ProviderName)) {
        reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Unknown provider' });
        return;
      }
      providerHealthService.resetCircuit(name as ProviderName);
      reply.code(200).send({ provider: name, circuitState: 'closed' });
    },
  );

  // ── Model Routing Config & Registry ───────────────────────────────────────
  app.get(
    '/routing/config',
    { preHandler: [authMiddleware], schema: { tags: ['routing'] } },
    async (_request, reply) => {
      const config = await configService.getConfig();
      const models = MODEL_REGISTRY.map((m) => ({
        ...m,
        configured: isProviderConfigured(m.provider) && !config.disabledProviders.includes(m.provider),
        pricing: PRICING_TABLE[m.model] ?? { inputPer1K: 0, outputPer1K: 0 },
        pricingVersion: PRICING_VERSION,
        estimatedLatencyMs: providerHealthService.getAvgLatencyMs(m.provider),
      }));

      reply.code(200).send({
        defaultStrategy: config.defaultStrategy,
        disabledProviders: config.disabledProviders,
        models,
        circuitBreakers: providerHealthService.getAllSnapshots(),
      });
    },
  );

  app.patch(
    '/routing/config',
    { preHandler: [authMiddleware], schema: { tags: ['routing'] } },
    async (request, reply) => {
      const parsed = z
        .object({
          defaultStrategy: z.enum(['lowest_cost', 'lowest_latency', 'balanced', 'quality', 'preferred']),
        })
        .safeParse(request.body);

      if (!parsed.success) {
        reply.code(400).send({ error: 'VALIDATION_ERROR' });
        return;
      }

      const updated = await configService.updateConfig({
        defaultStrategy: parsed.data.defaultStrategy,
      });
      reply.code(200).send({ defaultStrategy: updated.defaultStrategy });
    },
  );

  // ── Budget Management & Alerts ────────────────────────────────────────────
  app.get(
    '/budgets',
    { preHandler: [authMiddleware], schema: { tags: ['budgets'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const [budgets, alerts] = await Promise.all([
        budgetService.listWithUsage(userId),
        budgetService.listAlerts(userId),
      ]);
      reply.code(200).send({ budgets, alerts });
    },
  );

  const createBudgetSchema = z.object({
    name: z.string().min(1).max(80),
    period: z.enum(['daily', 'weekly', 'monthly']),
    limitUsd: z.number().positive(),
    provider: z.enum(['openai', 'claude', 'openrouter', 'groq']).nullable().optional(),
    model: z.string().max(128).nullable().optional(),
    alertThresholds: z.array(z.number().int().min(1).max(100)).optional(),
    enforceHardLimit: z.boolean().optional().default(false),
    notificationsEnabled: z.boolean().optional().default(true),
  });

  app.post(
    '/budgets',
    { preHandler: [authMiddleware], schema: { tags: ['budgets'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const parsed = createBudgetSchema.safeParse(request.body);
      if (!parsed.success) {
        reply.code(400).send({
          error: 'VALIDATION_ERROR',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const budget = await budgetService.createBudget(userId, parsed.data);
      reply.code(201).send({ budget });
    },
  );

  app.patch(
    '/budgets/:id',
    { preHandler: [authMiddleware], schema: { tags: ['budgets'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const { id } = request.params as { id: string };
      const parsed = z
        .object({
          name: z.string().min(1).max(80).optional(),
          limitUsd: z.number().positive().optional(),
          enforceHardLimit: z.boolean().optional(),
          notificationsEnabled: z.boolean().optional(),
          active: z.boolean().optional(),
        })
        .safeParse(request.body);

      if (!parsed.success) {
        reply.code(400).send({ error: 'VALIDATION_ERROR' });
        return;
      }

      const updated = await budgetService.updateBudget(id, userId, parsed.data);
      if (!updated) {
        reply.code(404).send({ error: 'NOT_FOUND', message: 'Budget not found' });
        return;
      }
      reply.code(200).send({ budget: updated });
    },
  );

  app.delete(
    '/budgets/:id',
    { preHandler: [authMiddleware], schema: { tags: ['budgets'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const { id } = request.params as { id: string };
      const deleted = await budgetService.deleteBudget(id, userId);
      if (!deleted) {
        reply.code(404).send({ error: 'NOT_FOUND' });
        return;
      }
      reply.code(200).send({ deleted: true, id });
    },
  );

  app.post(
    '/budgets/alerts/:id/ack',
    { preHandler: [authMiddleware], schema: { tags: ['budgets'] } },
    async (request, reply) => {
      const userId = request.authenticatedUser!.id;
      const { id } = request.params as { id: string };
      const ok = await budgetService.acknowledgeAlert(id, userId);
      if (!ok) {
        reply.code(404).send({ error: 'NOT_FOUND' });
        return;
      }
      reply.code(200).send({ acknowledged: true, id });
    },
  );
}

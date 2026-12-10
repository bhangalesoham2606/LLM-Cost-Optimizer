/**
 * Request Explorer Routes
 *
 * Server-side filtered, sorted, and paginated request observability endpoints.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth.middleware';
import { requestService } from '../services/request.service';

const explorerQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.enum(['createdAt', 'cost', 'latencyMs', 'tokensTotal']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  provider: z.string().optional(),
  model: z.string().optional(),
  status: z.string().optional(),
  cached: z.enum(['true', 'false']).optional(),
  cacheType: z.string().optional(),
  minCost: z.coerce.number().min(0).optional(),
  maxCost: z.coerce.number().min(0).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  search: z.string().optional(),
});

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function requestsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/requests',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Search, filter, sort, and paginate LLM request records',
        tags: ['requests'],
      },
    },
    async (request, reply) => {
      const userId = request.authenticatedUser?.id;
      if (!userId) {
        reply.code(401).send({ error: 'UNAUTHORIZED' });
        return;
      }

      const parsed = explorerQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'Invalid explorer filters',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const q = parsed.data;
      const result = await requestService.searchRequests({
        userId,
        page: q.page,
        limit: q.limit,
        sortBy: q.sortBy,
        sortOrder: q.sortOrder,
        provider: q.provider || undefined,
        model: q.model || undefined,
        status: q.status || undefined,
        cached: q.cached === undefined ? undefined : q.cached === 'true',
        cacheType: q.cacheType || undefined,
        minCost: q.minCost,
        maxCost: q.maxCost,
        startDate: q.startDate ? new Date(q.startDate) : undefined,
        endDate: q.endDate ? new Date(q.endDate) : undefined,
        search: q.search,
      });

      reply.code(200).send(result);
    },
  );

  app.get(
    '/requests/export',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Export filtered requests as CSV',
        tags: ['requests'],
      },
    },
    async (request, reply) => {
      const userId = request.authenticatedUser?.id;
      if (!userId) {
        reply.code(401).send({ error: 'UNAUTHORIZED' });
        return;
      }

      const parsed = explorerQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        reply.code(400).send({ error: 'VALIDATION_ERROR' });
        return;
      }

      const q = parsed.data;
      const result = await requestService.searchRequests({
        userId,
        page: 1,
        limit: 100,
        sortBy: q.sortBy,
        sortOrder: q.sortOrder,
        provider: q.provider || undefined,
        model: q.model || undefined,
        status: q.status || undefined,
        cached: q.cached === undefined ? undefined : q.cached === 'true',
        cacheType: q.cacheType || undefined,
        minCost: q.minCost,
        maxCost: q.maxCost,
        startDate: q.startDate ? new Date(q.startDate) : undefined,
        endDate: q.endDate ? new Date(q.endDate) : undefined,
        search: q.search,
      });

      const header =
        'id,created_at,status,provider,model,tokens_input,tokens_output,tokens_total,cost_usd,savings_usd,cached,cache_type,latency_ms';
      const lines = result.items.map((r) =>
        [
          r.id,
          r.createdAt.toISOString(),
          r.status,
          r.provider,
          r.model,
          r.tokensInput,
          r.tokensOutput,
          r.tokensTotal,
          r.cost,
          r.savings,
          r.cached,
          r.cacheType ?? 'miss',
          r.latencyMs,
        ]
          .map(escapeCsvCell)
          .join(','),
      );

      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="llm-requests.csv"')
        .code(200)
        .send([header, ...lines].join('\n'));
    },
  );

  app.get(
    '/requests/:id',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Inspect full details of a single LLM request record',
        tags: ['requests'],
      },
    },
    async (request, reply) => {
      const userId = request.authenticatedUser?.id;
      if (!userId) {
        reply.code(401).send({ error: 'UNAUTHORIZED' });
        return;
      }

      const { id } = request.params as { id: string };
      const record = await requestService.getById(
        id,
        userId,
        request.authenticatedUser?.role === 'admin',
      );

      if (!record) {
        reply.code(404).send({ error: 'NOT_FOUND', message: 'Request record not found' });
        return;
      }

      reply.code(200).send(record);
    },
  );
}

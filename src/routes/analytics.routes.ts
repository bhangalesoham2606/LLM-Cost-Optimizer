/**
 * Analytics Routes
 */
import type { FastifyInstance } from 'fastify';
import {
  analyticsController,
  analyticsExportController,
  topUsersController,
  historyController,
} from '../controllers/analytics.controller';
import { authMiddleware } from '../middleware/auth.middleware';

export async function analyticsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/analytics',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Retrieve cost, savings breakdown, provider/model metrics, period comparisons, and daily usage',
        tags: ['analytics'],
        security: [{ apiKey: [] }],
        headers: {
          type: 'object',
          properties: { 'x-api-key': { type: 'string' } },
        },
        querystring: {
          type: 'object',
          properties: {
            userId: { type: 'string' },
            days: { type: 'number', minimum: 1, maximum: 365, default: 30 },
            startDate: { type: 'string' },
            endDate: { type: 'string' },
            provider: { type: 'string' },
            model: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            additionalProperties: true,
          },
        },
      },
    },
    analyticsController,
  );

  app.get(
    '/analytics/export',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Export daily analytics summary as CSV',
        tags: ['analytics'],
      },
    },
    analyticsExportController,
  );

  app.get(
    '/analytics/top-users',
    {
      preHandler: [authMiddleware],
      schema: { tags: ['analytics'] },
    },
    topUsersController,
  );

  app.get(
    '/analytics/history',
    {
      preHandler: [authMiddleware],
      schema: { tags: ['analytics'] },
    },
    historyController,
  );
}

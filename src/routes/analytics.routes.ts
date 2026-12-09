/**
 * Analytics Routes
 *
 * Registers GET /analytics and GET /analytics/top-users with auth.
 */
import type { FastifyInstance } from 'fastify';
import { analyticsController, topUsersController, historyController } from '../controllers/analytics.controller';
import { authMiddleware } from '../middleware/auth.middleware';

export async function analyticsRoutes(app: FastifyInstance): Promise<void> {
  // GET /analytics — aggregated system or user-level summary
  app.get(
    '/analytics',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Retrieve cost and usage analytics',
        tags: ['analytics'],
        headers: {
          type: 'object',
          required: ['x-api-key'],
          properties: {
            'x-api-key': { type: 'string' },
          },
        },
        querystring: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              description: 'Filter by a specific user ID',
            },
            days: {
              type: 'number',
              minimum: 1,
              maximum: 365,
              default: 30,
              description: 'Number of days to include in the report',
            },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              totalRequests: { type: 'number' },
              totalCost: { type: 'number' },
              avgCostPerRequest: { type: 'number' },
              cachedRequests: { type: 'number' },
              cacheHitRate: { type: 'number' },
              totalTokensUsed: { type: 'number' },
              modelDistribution: { type: 'object', additionalProperties: true },
              providerDistribution: { type: 'object', additionalProperties: true },
              estimatedSavings: { type: 'number' },
            },
          },
        },
      },
    },
    analyticsController,
  );

  // GET /analytics/top-users — highest cost users
  app.get(
    '/analytics/top-users',
    {
      preHandler: [authMiddleware],
    },
    topUsersController,
  );

  // GET /analytics/history — recent requests for the user
  app.get(
    '/analytics/history',
    {
      preHandler: [authMiddleware],
    },
    historyController,
  );
}

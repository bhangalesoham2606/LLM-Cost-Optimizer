/**
 * Generate Routes
 *
 * Registers POST /generate with auth middleware applied.
 */
import type { FastifyInstance } from 'fastify';
import { generateController } from '../controllers/generate.controller';
import { authMiddleware } from '../middleware/auth.middleware';

export async function generateRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/generate',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Submit a prompt for optimized LLM processing',
        tags: ['generate'],
        headers: {
          type: 'object',
          required: ['x-api-key'],
          properties: {
            'x-api-key': { type: 'string', description: 'Your API key' },
          },
        },
        body: {
          type: 'object',
          required: ['prompt', 'userId'],
          properties: {
            prompt: {
              type: 'string',
              minLength: 1,
              maxLength: 32000,
              description: 'The input prompt to optimize and process',
            },
            priority: {
              type: 'string',
              enum: ['low', 'medium', 'high'],
              default: 'medium',
              description: 'Request priority — influences model selection',
            },
            userId: {
              type: 'string',
              description: 'The ID of the user making the request',
            },
          },
        },
        response: {
          200: {
            description: 'Successful response from the optimizer',
            type: 'object',
            properties: {
              response: { type: 'string' },
              modelUsed: { type: 'string' },
              tokensUsed: { type: 'number' },
              estimatedCost: { type: 'number' },
              actualCost: { type: 'number' },
              cached: { type: 'boolean' },
              latencyMs: { type: 'number' },
            },
          },
          400: { description: 'Validation error', type: 'object' },
          401: { description: 'Unauthorized', type: 'object' },
          429: { description: 'Rate limit exceeded', type: 'object' },
          502: { description: 'Provider error', type: 'object' },
        },
      },
    },
    generateController,
  );
}

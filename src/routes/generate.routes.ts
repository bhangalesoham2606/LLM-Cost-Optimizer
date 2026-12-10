/**
 * Generate & Prompt Optimization Routes
 */
import type { FastifyInstance } from 'fastify';
import {
  generateController,
  optimizePreviewController,
} from '../controllers/generate.controller';
import { authMiddleware } from '../middleware/auth.middleware';

export async function generateRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/generate',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Submit a prompt for optimized LLM processing, routing, caching, and budget enforcement',
        tags: ['generate'],
        security: [{ apiKey: [] }],
        headers: {
          type: 'object',
          properties: {
            'x-api-key': { type: 'string', description: 'Your API key' },
          },
        },
        body: {
          type: 'object',
          required: ['prompt'],
          properties: {
            prompt: { type: 'string', minLength: 1, maxLength: 32000 },
            systemPrompt: { type: 'string', maxLength: 16000 },
            priority: { type: 'string', enum: ['low', 'medium', 'high'], default: 'medium' },
            userId: { type: 'string' },
            provider: { type: 'string', enum: ['openai', 'claude', 'openrouter', 'groq'] },
            model: { type: 'string' },
            temperature: { type: 'number', minimum: 0, maximum: 2 },
            maxTokens: { type: 'integer', minimum: 1, maximum: 16384 },
            optimizePrompt: { type: 'boolean', default: true },
            bypassCache: { type: 'boolean', default: false },
            routingStrategy: {
              type: 'string',
              enum: ['lowest_cost', 'lowest_latency', 'balanced', 'quality', 'preferred'],
            },
            debug: { type: 'boolean', default: false },
          },
        },
        response: {
          200: {
            type: 'object',
            additionalProperties: true,
            properties: {
              requestId: { type: 'string', nullable: true },
              response: { type: 'string' },
              modelUsed: { type: 'string' },
              provider: { type: 'string' },
              tokensInput: { type: 'number' },
              tokensOutput: { type: 'number' },
              tokensUsed: { type: 'number' },
              estimatedCost: { type: 'number' },
              actualCost: { type: 'number' },
              inputCost: { type: 'number' },
              outputCost: { type: 'number' },
              savings: { type: 'number' },
              savingsSource: { type: 'string', nullable: true },
              cached: { type: 'boolean' },
              cacheType: { type: 'string', nullable: true },
              routingStrategy: { type: 'string' },
              routingDecision: { type: 'object', additionalProperties: true },
              fallbackUsed: { type: 'boolean' },
              latencyMs: { type: 'number' },
              debug: { type: 'object', additionalProperties: true },
            },
          },
          400: { type: 'object', additionalProperties: true },
          401: { type: 'object', additionalProperties: true },
          402: { type: 'object', additionalProperties: true },
          429: { type: 'object', additionalProperties: true },
          502: { type: 'object', additionalProperties: true },
        },
      },
    },
    generateController,
  );

  app.post(
    '/optimize/preview',
    {
      preHandler: [authMiddleware],
      schema: {
        description: 'Preview prompt optimization transformations and estimated token/cost savings without calling an LLM',
        tags: ['optimization'],
      },
    },
    optimizePreviewController,
  );
}

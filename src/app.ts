/**
 * Fastify Application Factory
 *
 * Builds and configures the Fastify instance with all plugins,
 * middleware, and routes. Exported for testing and server entry point.
 */
import Fastify, { type FastifyError } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import path from 'path';
import helmet from '@fastify/helmet';
import { env } from './config/env';
import { logger } from './utils/logger';
import { registerRateLimiter } from './middleware/rateLimiter.middleware';
import { generateRoutes } from './routes/generate.routes';
import { analyticsRoutes } from './routes/analytics.routes';
import { cacheService } from './cache/cache.service';

export async function buildApp() {
  const app = Fastify({
    logger: false, // Using our own Pino instance
    trustProxy: true,
  });

  // ── Security Plugins ─────────────────────────────────────────────────────
  await app.register(helmet, {
    contentSecurityPolicy: false, // Dashboard serves HTML
  });

  // ── Static File Serving (Dashboard) ──────────────────────────────────────
  await app.register(fastifyStatic, {
    root: path.join(__dirname, '..', 'frontend'),
    prefix: '/dashboard/',
    decorateReply: false,
  });

  await app.register(cors, {
    origin: env.NODE_ENV === 'production' ? false : true,
    methods: ['GET', 'POST'],
  });

  // ── Rate Limiting ─────────────────────────────────────────────────────────
  await registerRateLimiter(app);

  // ── Health Check ──────────────────────────────────────────────────────────
  app.get('/health', async (_request, reply) => {
    const redisOk = await cacheService.ping();

    reply.code(200).send({
      status: 'ok',
      timestamp: new Date().toISOString(),
      services: {
        redis: redisOk ? 'connected' : 'degraded',
      },
    });
  });

  // ── Root — redirect to dashboard ──────────────────────────────────────────
  app.get('/', async (_request, reply) => {
    reply.redirect('/dashboard/index.html');
  });

  // ── API Routes ────────────────────────────────────────────────────────────
  await app.register(generateRoutes, { prefix: '/api/v1' });
  await app.register(analyticsRoutes, { prefix: '/api/v1' });

  // ── Global Error Handler ──────────────────────────────────────────────────
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    logger.error(
      { err: error, statusCode: error.statusCode },
      'Unhandled error',
    );

    const statusCode = error.statusCode ?? 500;

    reply.code(statusCode).send({
      error: 'INTERNAL_ERROR',
      message:
        env.NODE_ENV === 'production'
          ? 'An unexpected error occurred'
          : error.message,
    });
  });

  // ── 404 Handler ───────────────────────────────────────────────────────────
  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: 'NOT_FOUND',
      message: `Route ${request.method} ${request.url} not found`,
    });
  });

  return app;
}

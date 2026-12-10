/**
 * Fastify Application Factory
 *
 * Builds and configures the Fastify instance with Swagger/OpenAPI, security headers,
 * static dashboard hosting, rate limiting, health checks, and API routes.
 */
import Fastify, { type FastifyError } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import path from 'path';
import fs from 'fs';
import helmet from '@fastify/helmet';
import { env } from './config/env';
import { logger } from './utils/logger';
import { registerRateLimiter } from './middleware/rateLimiter.middleware';
import { generateRoutes } from './routes/generate.routes';
import { analyticsRoutes } from './routes/analytics.routes';
import { requestsRoutes } from './routes/requests.routes';
import { platformRoutes } from './routes/platform.routes';
import { cacheService } from './cache/cache.service';
import { prisma } from './config/db';
import { getRegisteredProviders } from './core/optimizer/model.router';

export async function buildApp() {
  const app = Fastify({
    logger: false,
    bodyLimit: 256 * 1024, // 256 KB request size limit
    trustProxy: true,
  });

  // ── Security Plugins ─────────────────────────────────────────────────────
  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  // ── OpenAPI / Swagger ────────────────────────────────────────────────────
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'LLM Cost Optimizer API',
        description:
          'Intelligent LLM middleware platform for prompt optimization, multi-provider routing, semantic caching, budget enforcement, and cost analytics.',
        version: '2.0.0',
      },
      components: {
        securitySchemes: {
          apiKey: {
            type: 'apiKey',
            name: 'x-api-key',
            in: 'header',
          },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  // ── Static File Serving (Dashboard) ──────────────────────────────────────
  await app.register(fastifyStatic, {
    root: path.join(__dirname, '..', 'frontend'),
    prefix: '/dashboard/',
    decorateReply: false,
  });

  await app.register(cors, {
    origin: env.NODE_ENV === 'production' ? false : true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  });

  // ── Rate Limiting ─────────────────────────────────────────────────────────
  await registerRateLimiter(app);

  // ── Health Check ──────────────────────────────────────────────────────────
  app.get('/health', async (_request, reply) => {
    const [redisOk, postgresOk] = await Promise.all([
      cacheService.ping(),
      prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    ]);

    const configuredProviders = getRegisteredProviders();
    const healthy = redisOk && postgresOk;

    reply.code(postgresOk ? 200 : 503).send({
      status: healthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      services: {
        api: 'operational',
        postgres: postgresOk ? 'connected' : 'disconnected',
        redis: redisOk ? 'connected' : 'degraded',
        providersConfigured: configuredProviders.length,
        providers: configuredProviders,
      },
    });
  });

  // ── Root — public SaaS landing page ───────────────────────────────────────
  const landingPath = path.join(__dirname, '..', 'frontend', 'landing.html');
  app.get('/', async (_request, reply) => {
    const html = await fs.promises.readFile(landingPath, 'utf-8');
    reply.type('text/html; charset=utf-8').code(200).send(html);
  });

  app.get('/dashboard', async (_request, reply) => {
    reply.redirect('/dashboard/index.html');
  });

  // ── API Routes ────────────────────────────────────────────────────────────
  await app.register(generateRoutes, { prefix: '/api/v1' });
  await app.register(analyticsRoutes, { prefix: '/api/v1' });
  await app.register(requestsRoutes, { prefix: '/api/v1' });
  await app.register(platformRoutes, { prefix: '/api/v1' });

  // ── Global Error Handler ──────────────────────────────────────────────────
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    logger.error({ err: error, statusCode: error.statusCode }, 'Unhandled error');

    const statusCode = error.statusCode ?? 500;

    reply.code(statusCode).send({
      error: statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
      message:
        env.NODE_ENV === 'production' && statusCode >= 500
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

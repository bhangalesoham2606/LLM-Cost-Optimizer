/**
 * Server Entry Point
 *
 * Boots the application, connects to infrastructure (DB, Redis),
 * and starts listening. Handles graceful shutdown on SIGTERM/SIGINT.
 */
import { buildApp } from './app';
import { env } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/db';
import { cacheService } from './cache/cache.service';
import { logger } from './utils/logger';

async function bootstrap(): Promise<void> {
  logger.info(
    { env: env.NODE_ENV, port: env.PORT },
    '🚀 Starting LLM Cost Optimizer...',
  );

  // ── Connect to infrastructure ────────────────────────────────────────────
  try {
    await connectDatabase();
    logger.info('✅ PostgreSQL connected');
  } catch (err) {
    logger.fatal({ err }, '❌ Failed to connect to database — aborting');
    process.exit(1);
  }

  try {
    await cacheService.connect();
    logger.info('✅ Redis connected');
  } catch (err) {
    // Redis failure is non-fatal — system runs in degraded mode (no caching)
    logger.warn({ err }, '⚠️  Redis connection failed — running without cache');
  }

  // ── Build & start Fastify ─────────────────────────────────────────────────
  const app = await buildApp();

  try {
    await app.listen({ port: env.PORT, host: env.HOST });
    logger.info(
      `✅ Server listening on http://${env.HOST}:${env.PORT}`,
    );
  } catch (err) {
    logger.fatal({ err }, '❌ Failed to start server');
    process.exit(1);
  }

  // ── Graceful Shutdown ─────────────────────────────────────────────────────
  async function shutdown(signal: string): Promise<void> {
    logger.info({ signal }, 'Graceful shutdown initiated...');

    try {
      await app.close();
      await disconnectDatabase();
      await cacheService.disconnect();
      logger.info('✅ Shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // Handle uncaught errors — attempt graceful shutdown before exit
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception — shutting down');
    void app.close()
      .then(() => disconnectDatabase())
      .then(() => cacheService.disconnect())
      .finally(() => process.exit(1));
  });

  process.on('unhandledRejection', (reason) => {
    logger.fatal({ reason }, 'Unhandled promise rejection — shutting down');
    void app.close()
      .then(() => disconnectDatabase())
      .then(() => cacheService.disconnect())
      .finally(() => process.exit(1));
  });
}

bootstrap().catch((err) => {
  console.error('Fatal bootstrap error:', err);
  process.exit(1);
});

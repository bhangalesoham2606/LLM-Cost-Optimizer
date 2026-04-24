/**
 * Redis-backed cache service.
 * Handles prompt response caching with configurable TTL.
 */
import Redis from 'ioredis';
import { env } from '../config/env';
import { logger } from '../utils/logger';

interface CachedEntry {
  response: string;
  model: string;
  tokensTotal: number;
  cachedAt: string;
}

class CacheService {
  private client: Redis;
  private readonly defaultTTL: number;
  private isConnected = false;

  constructor() {
    this.defaultTTL = env.CACHE_TTL;

    this.client = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => {
        if (times > 5) {
          logger.error('Redis: max reconnection attempts reached');
          return null;
        }
        return Math.min(times * 200, 2000);
      },
    });

    this.client.on('connect', () => {
      this.isConnected = true;
      logger.info('Redis: connected');
    });

    this.client.on('error', (err) => {
      this.isConnected = false;
      logger.error({ err }, 'Redis connection error');
    });

    this.client.on('close', () => {
      this.isConnected = false;
    });
  }

  async connect(): Promise<void> {
    await this.client.connect();
  }

  async disconnect(): Promise<void> {
    await this.client.quit();
  }

  /**
   * Retrieve a cached response by prompt hash.
   * Returns null on cache miss or Redis failure (fail-open strategy).
   */
  async get(hash: string): Promise<CachedEntry | null> {
    if (!this.isConnected) return null;

    try {
      const raw = await this.client.get(`llmopt:${hash}`);
      if (!raw) return null;

      return JSON.parse(raw) as CachedEntry;
    } catch (err) {
      logger.warn({ err, hash }, 'Cache GET failed — treating as miss');
      return null;
    }
  }

  /**
   * Store a response in the cache with TTL.
   */
  async set(
    hash: string,
    entry: CachedEntry,
    ttl = this.defaultTTL,
  ): Promise<void> {
    if (!this.isConnected) return;

    try {
      await this.client.setex(`llmopt:${hash}`, ttl, JSON.stringify(entry));
    } catch (err) {
      logger.warn({ err, hash }, 'Cache SET failed — continuing without cache');
    }
  }

  /**
   * Explicitly invalidate a cached entry.
   */
  async invalidate(hash: string): Promise<void> {
    if (!this.isConnected) return;
    await this.client.del(`llmopt:${hash}`);
  }

  /**
   * Health check — returns true if Redis is reachable.
   */
  async ping(): Promise<boolean> {
    try {
      const result = await this.client.ping();
      return result === 'PONG';
    } catch {
      return false;
    }
  }
}

// Singleton export
export const cacheService = new CacheService();
export type { CachedEntry };

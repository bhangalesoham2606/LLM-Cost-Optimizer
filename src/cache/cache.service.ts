/**
 * Redis-backed exact cache service.
 * Handles user-isolated prompt response caching, TTL inspection, and cache management.
 */
import Redis from 'ioredis';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import type { ProviderName } from '../types/request.types';

export interface CachedEntry {
  response: string;
  model: string;
  provider?: ProviderName;
  userId?: string;
  promptPreview?: string;
  tokensTotal: number;
  hitCount?: number;
  cachedAt: string;
}

export interface ExactCacheListItem {
  id: string;
  cacheType: 'exact';
  promptPreview: string;
  model: string;
  provider: string;
  hitCount: number;
  createdAt: string;
  expiresAt: string | null;
  ttlSeconds: number;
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

  isReady(): boolean {
    return this.isConnected;
  }

  async get(hash: string): Promise<CachedEntry | null> {
    if (!this.isConnected) return null;

    try {
      const key = `llmopt:${hash}`;
      const raw = await this.client.get(key);
      if (!raw) return null;

      const parsed = JSON.parse(raw) as CachedEntry;
      // Increment hitCount best-effort while preserving remaining TTL
      const ttl = await this.client.ttl(key);
      if (ttl > 0) {
        const updated: CachedEntry = { ...parsed, hitCount: (parsed.hitCount ?? 0) + 1 };
        void this.client.setex(key, ttl, JSON.stringify(updated)).catch(() => {});
      }
      return parsed;
    } catch (err) {
      logger.warn({ err, hash }, 'Cache GET failed — treating as miss');
      return null;
    }
  }

  async set(
    hash: string,
    entry: CachedEntry,
    ttl = this.defaultTTL,
  ): Promise<void> {
    if (!this.isConnected || ttl <= 0) return;

    try {
      const payload: CachedEntry = {
        ...entry,
        hitCount: entry.hitCount ?? 0,
      };
      await this.client.setex(`llmopt:${hash}`, ttl, JSON.stringify(payload));
    } catch (err) {
      logger.warn({ err, hash }, 'Cache SET failed — continuing without cache');
    }
  }

  async invalidate(hash: string): Promise<boolean> {
    if (!this.isConnected) return false;
    try {
      const key = hash.startsWith('llmopt:') ? hash : `llmopt:${hash}`;
      const deleted = await this.client.del(key);
      return deleted > 0;
    } catch (err) {
      logger.warn({ err, hash }, 'Cache INVALIDATE failed');
      return false;
    }
  }

  async invalidateForUser(hash: string, userId: string): Promise<boolean> {
    if (!this.isConnected) return false;
    try {
      const key = hash.startsWith('llmopt:') ? hash : `llmopt:${hash}`;
      const raw = await this.client.get(key);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as CachedEntry;
      if (parsed.userId && parsed.userId !== userId) {
        return false;
      }
      const deleted = await this.client.del(key);
      return deleted > 0;
    } catch {
      return false;
    }
  }

  async listEntries(userId?: string, limit = 100): Promise<ExactCacheListItem[]> {
    if (!this.isConnected) return [];

    try {
      const keys: string[] = [];
      let cursor = '0';
      do {
        const [nextCursor, batch] = await this.client.scan(cursor, 'MATCH', 'llmopt:*', 'COUNT', 100);
        cursor = nextCursor;
        keys.push(...batch);
      } while (cursor !== '0' && keys.length < limit * 2);

      const items: ExactCacheListItem[] = [];
      for (const key of keys) {
        if (items.length >= limit) break;
        const [raw, ttl] = await Promise.all([this.client.get(key), this.client.ttl(key)]);
        if (!raw) continue;
        try {
          const entry = JSON.parse(raw) as CachedEntry;
          if (userId && entry.userId && entry.userId !== userId) continue;
          const hashId = key.replace(/^llmopt:/, '');
          items.push({
            id: hashId,
            cacheType: 'exact',
            promptPreview: entry.promptPreview ?? '(hashed prompt)',
            model: entry.model,
            provider: entry.provider ?? 'unknown',
            hitCount: entry.hitCount ?? 0,
            createdAt: entry.cachedAt,
            expiresAt: ttl > 0 ? new Date(Date.now() + ttl * 1000).toISOString() : null,
            ttlSeconds: ttl,
          });
        } catch {
          // Skip malformed entries
        }
      }
      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (err) {
      logger.warn({ err }, 'Cache listEntries failed');
      return [];
    }
  }

  async clearEntries(userId?: string): Promise<number> {
    if (!this.isConnected) return 0;

    try {
      let deletedCount = 0;
      let cursor = '0';
      do {
        const [nextCursor, batch] = await this.client.scan(cursor, 'MATCH', 'llmopt:*', 'COUNT', 100);
        cursor = nextCursor;

        if (!userId) {
          if (batch.length > 0) {
            deletedCount += await this.client.del(...batch);
          }
        } else {
          for (const key of batch) {
            const raw = await this.client.get(key);
            if (!raw) continue;
            try {
              const entry = JSON.parse(raw) as CachedEntry;
              if (!entry.userId || entry.userId === userId) {
                deletedCount += await this.client.del(key);
              }
            } catch {
              // ignore
            }
          }
        }
      } while (cursor !== '0');

      return deletedCount;
    } catch (err) {
      logger.warn({ err }, 'Cache clearEntries failed');
      return 0;
    }
  }

  async getMemoryStats(): Promise<{ connected: boolean; totalKeys: number; memoryUsedBytes: number; memoryHuman: string }> {
    if (!this.isConnected) {
      return { connected: false, totalKeys: 0, memoryUsedBytes: 0, memoryHuman: '0 B' };
    }

    try {
      const [info, entries] = await Promise.all([
        this.client.info('memory'),
        this.listEntries(undefined, 500),
      ]);
      const bytesMatch = info.match(/used_memory:(\d+)/);
      const humanMatch = info.match(/used_memory_human:([^\r\n]+)/);

      return {
        connected: true,
        totalKeys: entries.length,
        memoryUsedBytes: bytesMatch ? Number(bytesMatch[1]) : 0,
        memoryHuman: humanMatch ? humanMatch[1]!.trim() : 'N/A',
      };
    } catch {
      return { connected: false, totalKeys: 0, memoryUsedBytes: 0, memoryHuman: 'N/A' };
    }
  }

  async ping(): Promise<boolean> {
    try {
      const result = await this.client.ping();
      return result === 'PONG';
    } catch {
      return false;
    }
  }
}

export const cacheService = new CacheService();

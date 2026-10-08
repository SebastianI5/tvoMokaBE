import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import Redis from 'ioredis';
import { AppModule } from '../src/app.module';
import { RedisThrottlerStorage } from '../src/common/throttler/redis-throttler.storage';

/**
 * Exercises the Redis-backed rate-limit store against a live Redis.
 *
 * The store fails open on error, which is the right trade for availability but
 * means a broken implementation would look exactly like a working one from the
 * outside: every request allowed, nothing logged as a limit. These assertions
 * are what distinguish the two.
 */
describe('RedisThrottlerStorage (e2e)', () => {
  let storage: RedisThrottlerStorage;
  let config: ConfigService;
  let redis: Redis;
  const key = `test-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    config = moduleRef.get(ConfigService);
    storage = new RedisThrottlerStorage(config);
    redis = new Redis({
      host: config.getOrThrow<string>('REDIS_HOST'),
      port: config.getOrThrow<number>('REDIS_PORT'),
      password: config.get<string>('REDIS_PASSWORD') || undefined,
    });
  });

  afterAll(async () => {
    const keys = await redis.keys(`throttle:*${key}*`);
    if (keys.length) await redis.del(...keys);
    await redis.quit();
    await storage.onApplicationShutdown();
  });

  it('counts hits across calls rather than starting fresh each time', async () => {
    const first = await storage.increment(key, 60_000, 5, 0, 'default');
    const second = await storage.increment(key, 60_000, 5, 0, 'default');
    const third = await storage.increment(key, 60_000, 5, 0, 'default');

    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
    expect(third.totalHits).toBe(3);
    expect(third.isBlocked).toBe(false);
  });

  it('shares counters between instances, as separate replicas would', async () => {
    const other = new RedisThrottlerStorage(config);
    const shared = `${key}-shared`;
    try {
      await storage.increment(shared, 60_000, 10, 0, 'default');
      const fromOther = await other.increment(shared, 60_000, 10, 0, 'default');

      // The whole point of the change: a second process continues the count
      // instead of restarting it. With the in-memory default this is 1.
      expect(fromOther.totalHits).toBe(2);
    } finally {
      await other.onApplicationShutdown();
    }
  });

  it('blocks once the limit is exceeded', async () => {
    const blockKey = `${key}-block`;
    const limit = 3;
    let last = await storage.increment(
      blockKey,
      60_000,
      limit,
      30_000,
      'default',
    );
    for (let i = 1; i < limit; i += 1) {
      last = await storage.increment(
        blockKey,
        60_000,
        limit,
        30_000,
        'default',
      );
    }
    expect(last.isBlocked).toBe(false);

    const exceeded = await storage.increment(
      blockKey,
      60_000,
      limit,
      30_000,
      'default',
    );
    expect(exceeded.totalHits).toBe(limit + 1);
    expect(exceeded.isBlocked).toBe(true);
    expect(exceeded.timeToBlockExpire).toBeGreaterThan(0);
  });

  it('gives the counter a TTL so a caller is never locked out for good', async () => {
    const ttlKey = `${key}-ttl`;
    await storage.increment(ttlKey, 60_000, 5, 0, 'default');

    // Built from THROTTLE_PREFIX rather than hardcoded: the e2e run namespaces
    // its counters so consecutive runs do not inherit each other's, and a
    // literal `throttle:default:...` here would read a key that does not exist
    // and report -2 — a missing key looks the same as one with no expiry.
    const namespace = process.env.THROTTLE_PREFIX;
    const prefix = namespace ? `throttle:${namespace}:` : 'throttle:';
    const ttl = await redis.pttl(`${prefix}default:${ttlKey}`);

    // -1 means the key exists with no expiry, which would persist the count
    // forever. That is the bug the Lua script's PEXPIRE guards against.
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it('keeps separate throttler names in separate buckets', async () => {
    const sharedKey = `${key}-named`;
    const a = await storage.increment(sharedKey, 60_000, 5, 0, 'login');
    const b = await storage.increment(sharedKey, 60_000, 5, 0, 'register');

    expect(a.totalHits).toBe(1);
    expect(b.totalHits).toBe(1);
  });
});

import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import Redis from 'ioredis';
import { buildRedisConnectionOptions } from '../../config/redis.connection';

/**
 * Rate-limit counters in Redis instead of in each process's memory.
 *
 * The default `ThrottlerStorage` is a per-process Map, which makes every limit
 * in this application wrong as soon as there is more than one instance: with
 * N replicas behind a load balancer, a limit of 5 login attempts per minute
 * actually allows 5N, and the brute-force protection on `/auth/login` is the
 * one that matters. It also resets on every deploy, so a restart clears an
 * attacker's counter.
 *
 * Implemented directly rather than via a package because it is one Lua script:
 * `INCR` plus `PEXPIRE` on first hit, which is atomic without a transaction
 * and cannot leave a key without a TTL — the failure mode that would otherwise
 * lock a caller out permanently.
 */
@Injectable()
export class RedisThrottlerStorage
  implements ThrottlerStorage, OnApplicationShutdown
{
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly redis: Redis;

  /**
   * Returns the new count and the remaining TTL in one round trip.
   *
   * `PEXPIRE` is applied only when the counter was just created, so a key's
   * window is fixed from its first hit rather than sliding forward with each
   * request — otherwise a steady stream of requests would extend the block
   * indefinitely.
   */
  private static readonly INCREMENT_SCRIPT = `
    local hits = redis.call('INCR', KEYS[1])
    if hits == 1 then
      redis.call('PEXPIRE', KEYS[1], ARGV[1])
    end
    local blocked = redis.call('GET', KEYS[2])
    if blocked then
      return { hits, redis.call('PTTL', KEYS[1]), 1, redis.call('PTTL', KEYS[2]) }
    end
    if hits > tonumber(ARGV[2]) then
      redis.call('SET', KEYS[2], 1, 'PX', ARGV[3])
      return { hits, redis.call('PTTL', KEYS[1]), 1, tonumber(ARGV[3]) }
    end
    return { hits, redis.call('PTTL', KEYS[1]), 0, 0 }
  `;

  /**
   * Resolves once the client is usable, or rejects if it cannot connect.
   *
   * `increment` awaits this before its first command. Without it, requests
   * arriving in the moments after boot are rejected by ioredis with "Stream
   * isn't writeable" and fail open — so the window where rate limiting matters
   * most, immediately after a deploy or restart, would be the window where it
   * does not apply. That is not hypothetical: it is what this class did until
   * the storage tests caught it.
   */
  private readonly ready: Promise<void>;

  /**
   * Key namespace, so separate runs do not share counters.
   *
   * Shared counters are the correct production behaviour — that is the whole
   * point of moving them out of process memory — but they make the e2e suite
   * depend on wall-clock time: its files log in seven times from one address
   * against a limit of ten per minute, so a second run inside the same window
   * fails on 429 rather than on anything it meant to assert. `THROTTLE_PREFIX`
   * lets the suite give each run its own namespace. Unset in production, where
   * every replica must share one.
   */
  private readonly prefix: string;

  constructor(private readonly config: ConfigService) {
    const namespace = config.get<string>('THROTTLE_PREFIX');
    this.prefix = namespace ? `throttle:${namespace}:` : 'throttle:';

    this.redis = new Redis({
      ...buildRedisConnectionOptions(config),
      // The throttler must not become the reason a request hangs. On a Redis
      // outage the commands below reject quickly and `increment` fails open
      // rather than queueing indefinitely.
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
    });

    // Attached before connecting: an 'error' with no listener is an unhandled
    // exception on an ioredis client.
    this.redis.on('error', (err) => {
      this.logger.warn(`Throttler Redis error: ${err.message}`);
    });

    this.ready = this.redis.connect().catch((err: Error) => {
      this.logger.warn(`Throttler Redis unavailable at boot: ${err.message}`);
      // Swallowed rather than rethrown: a Redis that is slow to start must not
      // prevent the API from booting. `increment` then fails open per request
      // and recovers on its own once ioredis reconnects.
    });
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const hitKey = `${this.prefix}${throttlerName}:${key}`;
    const blockKey = `${this.prefix}${throttlerName}:${key}:blocked`;

    try {
      await this.ready;
      const [hits, hitTtl, isBlocked, blockTtl] = (await this.redis.eval(
        RedisThrottlerStorage.INCREMENT_SCRIPT,
        2,
        hitKey,
        blockKey,
        // `ttl` and `blockDuration` arrive in milliseconds from @nestjs/throttler.
        String(ttl),
        String(limit),
        String(blockDuration),
      )) as [number, number, number, number];

      return {
        totalHits: hits,
        timeToExpire: Math.max(0, Math.ceil(hitTtl / 1000)),
        isBlocked: isBlocked === 1,
        timeToBlockExpire: Math.max(0, Math.ceil(blockTtl / 1000)),
      };
    } catch (err) {
      // Failing open is the deliberate choice: a Redis outage should degrade
      // rate limiting, not take down authentication for every user. The log is
      // what makes the degraded state visible.
      this.logger.error(
        `Throttler storage unavailable, allowing request: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return {
        totalHits: 1,
        timeToExpire: Math.ceil(ttl / 1000),
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    }
  }

  async onApplicationShutdown(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}

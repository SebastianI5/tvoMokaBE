import { config as dotenv } from 'dotenv';
import Redis from 'ioredis';

dotenv();

/**
 * Gives the run its own rate-limit namespace, and clears the previous one.
 *
 * Rate limiting is backed by Redis so that limits hold across replicas, which
 * means the counters also outlive the process. The suite logs in seven times
 * from a single address against a limit of ten per minute, so a second run
 * inside the same window trips the limiter and files fail on 429 rather than on
 * what they set out to assert. Under the old in-memory store this could not
 * happen: every run started with an empty Map. Making the limiter correct in
 * production is what made the suite stateful.
 *
 * A per-run prefix is the fix rather than raising the limit in tests, because
 * the limits are part of what the suite exercises. `provide` hands the value to
 * the workers, where `vitest-setup.ts` puts it in the environment before the
 * application reads its configuration.
 *
 * Old namespaces are deleted here so repeated runs do not accumulate keys; they
 * would expire on their own, but only after their window.
 */
export default async function setup({
  provide,
}: {
  provide: (key: string, value: unknown) => void;
}): Promise<void> {
  const namespace = `e2e-${Date.now().toString(36)}`;
  provide('throttlePrefix', namespace);
  // Also set here so a worker that reads the environment before the provided
  // value arrives still gets a namespace rather than the production default.
  process.env.THROTTLE_PREFIX = namespace;

  const redis = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  });

  try {
    await redis.connect();

    // `scanStream` rather than `keys`: it does not block the server on a large
    // keyspace, which matters if this ever points at a shared Redis. Matching
    // only `throttle:*` leaves BullMQ's queues alone.
    const stream = redis.scanStream({ match: 'throttle:*', count: 200 });
    for await (const keys of stream as AsyncIterable<string[]>) {
      if (keys.length) {
        await redis.del(...keys);
      }
    }
  } catch (err) {
    // Not fatal: a run without Redis fails on its own terms, with a clearer
    // message than anything this could add.
    console.warn(
      `[e2e] Could not clear rate-limit counters: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  } finally {
    redis.disconnect();
  }
}

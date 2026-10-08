import 'reflect-metadata';
import { basename } from 'node:path';
import { expect, inject } from 'vitest';

declare module 'vitest' {
  interface ProvidedContext {
    throttlePrefix: string;
  }
}

/**
 * The e2e suite must connect as the application role.
 *
 * Its isolation assertions are only meaningful against a role that row-level
 * security applies to: a superuser or the table owner without FORCE bypasses
 * the policies, and every check would pass while proving nothing. The
 * conformance suite refuses to run in that case, and this default keeps a
 * developer's `.env` — which may well point at the bootstrap superuser — from
 * silently weakening the run.
 *
 * Override by exporting DB_USERNAME/DB_PASSWORD before invoking vitest.
 */
process.env.DB_USERNAME = process.env.DB_USERNAME ?? 'tvomoka_app';
process.env.DB_PASSWORD = process.env.DB_PASSWORD ?? 'tvomoka_app';

/**
 * Namespaces this run's rate-limit counters.
 *
 * Set from the value `vitest-global-setup.ts` provides, before any test file
 * imports AppModule and the application reads its configuration. Without it the
 * suite shares production's counter namespace, and consecutive runs fail on 429
 * because the limits it exercises are genuinely still in force from last time.
 */
const provided = inject('throttlePrefix');
if (typeof provided === 'string' && provided) {
  // Per *file*, not merely per run. The suite makes twelve login attempts
  // against a limit of ten per minute from one address, so with a single shared
  // namespace whichever file ran last failed on 429 — and which file that was
  // depended on ordering, which is the worst kind of flake to chase. Each file
  // gets its own counters, so the limits stay exactly as production has them
  // and `throttler-storage.e2e-spec.ts` still exercises the sharing behaviour
  // directly.
  // The worker id is not enough: `fileParallelism` is off, so one worker runs
  // every file and the id is constant. The file path is what differs, and this
  // setup module is evaluated once per file before its tests import AppModule.
  const testPath = expect.getState().testPath ?? 'unknown';
  const file = basename(testPath).replace(/\.e2e-spec\.ts$/, '');
  // A random suffix as well as the file name. The file name alone still shares
  // counters between consecutive runs of the same file inside one minute — the
  // exact case of running the suite twice in a row, or of `vitest` retrying —
  // and the seeded accounts are few enough that the per-route limits are then
  // genuinely reached. The limits themselves stay at production values;
  // `throttler-storage.e2e-spec.ts` is what covers the sharing behaviour.
  const unique = Math.random().toString(36).slice(2, 8);
  process.env.THROTTLE_PREFIX = `${provided}-${file}-${unique}`;
}

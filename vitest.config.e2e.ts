import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * Nest 11+/@nestjs/typeorm ship as ESM — Jest CJS cannot load them.
 * E2E runs on Vitest + SWC (emitDecoratorMetadata) like upstream Nest packages.
 */
export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2022',
        parser: {
          syntax: 'typescript',
          decorators: true,
        },
        transform: {
          legacyDecorator: true,
          decoratorMetadata: true,
        },
      },
    }),
  ],
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
    setupFiles: ['test/vitest-setup.ts'],
    // Runs once per run, before any test file: clears the Redis-backed
    // rate-limit counters left behind by the previous run, which would
    // otherwise block the suite's repeated logins.
    globalSetup: ['test/vitest-global-setup.ts'],
  },
});

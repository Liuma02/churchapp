import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const source = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@studio/shared': source('./packages/shared/src/index.ts'),
      '@studio/scripture-engine': source('./packages/scripture-engine/src/index.ts'),
      '@studio/database': source('./packages/database/src/index.ts'),
      '@renderer': source('./apps/desktop/renderer/src'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    pool: 'forks',
    maxWorkers: 2,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});

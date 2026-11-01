import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 180_000, fileParallelism: false },
  resolve: { alias: { '@alta/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) } },
});

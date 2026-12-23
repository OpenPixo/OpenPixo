import path from 'node:path';
import { defineConfig } from 'vitest/config';

import { requireCurrentWorkspaceBuilds } from '../../packages/metatool/src/workspace-builds.js';

// The daemon imports the workspace packages through their built output.
await requireCurrentWorkspaceBuilds({
  app: 'daemon',
  development: false,
  workspaceRoot: path.resolve(import.meta.dirname, '../..'),
});

export default defineConfig({
  test: {
    environment: 'node',
    // These suites mutate process-wide env/PATH and bind real local servers.
    // Keep files serial so fake agent binaries stay scoped to their tests.
    fileParallelism: false,
    include: ['tests/**/*.test.{ts,tsx,js,mjs,cjs}'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 20_000,
  },
});

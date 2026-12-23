import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

import { requireCurrentWorkspaceBuilds } from '../../packages/metatool/src/workspace-builds.js';

// The web app imports most workspace packages through their built output. Vitest follows
// the `development` export condition, so the ones that declare it load from source.
await requireCurrentWorkspaceBuilds({
  app: 'web',
  development: true,
  workspaceRoot: resolve(__dirname, '../..'),
});

export default defineConfig({
  resolve: {
    alias: {
      'motion/react': resolve(__dirname, 'tests/helpers/motion-mock.tsx'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    // Keep this above the shared Testing Library asyncUtilTimeout so failed
    // waits retain Testing Library's assertion/DOM diagnostics.
    testTimeout: 5_000,
    setupFiles: ['./tests/setup/jsdom-lexical.ts', './tests/setup/coalesced-get-reset.ts'],
  },
});

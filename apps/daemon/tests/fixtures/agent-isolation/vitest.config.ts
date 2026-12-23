// The daemon's real test config, pointed at the probe beside it. The probe is no
// *.test.ts file, so only tests/agent-isolation.test.ts runs it.
import { defineConfig } from 'vitest/config';

import daemonConfig from '../../../vitest.config.js';

export default defineConfig({
  ...daemonConfig,
  test: {
    ...daemonConfig.test,
    include: ['tests/fixtures/agent-isolation/forgetful.probe.ts'],
    testTimeout: 60_000,
  },
});

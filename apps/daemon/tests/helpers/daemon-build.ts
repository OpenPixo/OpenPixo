import path from 'node:path';

import { requireCurrentBuilds } from '../../../../packages/metatool/src/workspace-builds.js';

const root = path.resolve(import.meta.dirname, '../..');

/**
 * Call this first in a test that lets the daemon run its own `pixo` command. That runs
 * dist/cli.js, while everything else in these tests runs from source.
 */
export async function requireDaemonBuild(): Promise<void> {
  await requireCurrentBuilds(
    [[{ name: '@openpixo/daemon', outputs: [path.join(root, 'dist', 'cli.js')], root }]],
    path.resolve(root, '../..'),
  );
}

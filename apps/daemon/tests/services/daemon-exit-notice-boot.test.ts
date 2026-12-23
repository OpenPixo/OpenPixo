import { mkdirSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';

import { afterAll, expect, it, vi } from 'vitest';

import { startServer } from '../../src/server.js';
import { previousDaemonExitNotice } from '../../src/services/daemon-exit-log.js';
import { daemonHealthPaths } from '../../src/services/daemon-health.js';

/** What the notice says at the moment the daemon asks for it. */
const notices = vi.hoisted((): Array<string | null> => []);
vi.mock('../../src/services/daemon-exit-log.js', async (original) => {
  const actual = await original<typeof import('../../src/services/daemon-exit-log.js')>();
  return { ...actual, logPreviousDaemonExit: (dataRoot: string) => { notices.push(actual.previousDaemonExitNotice(dataRoot)); } };
});

let started: { server: Server; shutdown?: () => Promise<void> | void } | undefined;
afterAll(async () => {
  if (started?.server.listening) {
    const closed = new Promise<void>((resolve) => started!.server.close(() => resolve()));
    started.server.closeAllConnections();
    await closed;
  }
  await started?.shutdown?.();
});

it('names the daemon that vanished before the new one replaces its checkpoint', async () => {
  const dataRoot = process.env.PIXO_DATA_DIR!;
  const checkpoint = daemonHealthPaths(dataRoot).current;
  mkdirSync(path.dirname(checkpoint), { recursive: true });
  const startedAt = Date.UTC(2026, 0, 2, 3, 0, 0);
  writeFileSync(checkpoint, JSON.stringify({ schemaVersion: 1, pid: 4321, startedAt, updatedAt: startedAt + 90_000, state: 'running' }));

  started = await startServer({ port: 0, returnServer: true }) as typeof started;

  expect(notices).toEqual([expect.stringContaining('previous daemon process 4321 ended without a clean shutdown; last activity at 2026-01-02T03:01:30.000Z')]);
  expect(previousDaemonExitNotice(dataRoot)).toBeNull();
}, 60_000);

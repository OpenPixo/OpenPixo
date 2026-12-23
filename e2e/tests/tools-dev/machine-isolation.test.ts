// @vitest-environment node

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { isolateFromMachine } from '@/tools-dev/isolation';

const executable = (name: string) => process.platform === 'win32' ? `${name}.cmd` : name;

describe('e2e runs on a developer machine', () => {
  let root: string;
  let machine: NodeJS.ProcessEnv;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pixo-e2e-machine-'));
    const programs = join(root, 'programs');
    await mkdir(programs);
    for (const name of ['codex', 'claude', 'git']) await writeFile(join(programs, executable(name)), '');
    machine = { PATH: programs, CODEX_BIN: join(programs, executable('codex')), FAL_KEY: 'stand-in' };
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  });

  test('[P0] the harness starts tools-dev without the machine\'s agents, keys or .env files', async () => {
    const pnpm = join(root, 'pnpm.mjs');
    await writeFile(pnpm, [
      "import { readdirSync } from 'node:fs';",
      "import { delimiter } from 'node:path';",
      'const { PATH, CODEX_BIN = null, FAL_KEY = null } = process.env;',
      'const programs = PATH.split(delimiter).flatMap((folder) => readdirSync(folder));',
      'console.log(JSON.stringify({ args: process.argv.slice(2), programs, CODEX_BIN, FAL_KEY }));',
    ].join('\n'));
    isolateFromMachine(machine);
    for (const name of ['PATH', 'CODEX_BIN', 'FAL_KEY']) vi.stubEnv(name, machine[name]);
    vi.stubEnv('npm_execpath', pnpm);
    vi.stubEnv('PIXO_E2E_PNPM_COMMAND', undefined);
    vi.resetModules();
    const { runToolsDevJson } = await import('@/tools-dev/cli');

    const started = await runToolsDevJson(root, {
      codexHomeDir: join(root, 'codex-home'), dataDir: join(root, 'data'), namespace: 'machine', root, toolsDevRoot: root,
    }, ['status', '--json']);

    expect(started).toEqual({
      args: ['tools-dev', 'status', '--json', '--no-env-file'], programs: [executable('git')], CODEX_BIN: null, FAL_KEY: null,
    });
  });

  test('[P0] this run itself is isolated', () => {
    expect(process.env.PIXO_AGENT_HOME).toContain('pixo-e2e-tools-');
  });

  test('[P0] an open live gate keeps the real programs, except in CI', () => {
    const live = { ...machine, OPENPIXO_LIVE_CODEX: '1' };
    isolateFromMachine(live);
    expect(live).toMatchObject(machine);

    const ci: NodeJS.ProcessEnv = { ...live, CI: '1' };
    isolateFromMachine(ci);
    expect(ci.CODEX_BIN).toBeUndefined();
  });
});

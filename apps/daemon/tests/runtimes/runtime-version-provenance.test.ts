import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  detectAgents,
  detectAgent,
  ensureDetectedRuntimeVersions,
  getDetectedRuntimeVersions,
} from '../../src/runtimes/detection.js';
import { AGENT_DEFS } from '../../src/runtimes/registry.js';
import { resolveAgentLaunchAsync } from '../../src/runtimes/launch.js';

const roots: string[] = [];
const originalPath = process.env.PATH;

afterEach(() => {
  vi.useRealTimers();
  process.env.PATH = originalPath;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function executable(name: string, version: string): string {
  const root = mkdtempSync(join(tmpdir(), 'pixo-runtime-version-'));
  roots.push(root);
  const bin = join(root, process.platform === 'win32' ? `${name}.cmd` : name);
  writeFileSync(bin, process.platform === 'win32'
    ? `@echo off\r\n${version ? `echo ${version}` : 'exit /b 0'}\r\n`
    : `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(version)}\n`, 'utf8');
  chmodSync(bin, 0o755);
  process.env.PATH = `${root}${delimiter}${originalPath ?? ''}`;
  return bin;
}

/**
 * A CLI whose `--version` prints the contents of `versionFile` and counts its calls in `countFile`.
 * With `slowFirstCall`, the first call outlasts the 3 s probe limit before answering.
 */
function versionFromFile(name: string, options: { slowFirstCall?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pixo-runtime-version-file-'));
  roots.push(root);
  const versionFile = join(root, 'version');
  const countFile = join(root, 'probes');
  writeFileSync(versionFile, '');
  writeFileSync(countFile, '');
  const path = join(root, process.platform === 'win32' ? `${name}.cmd` : name);
  writeFileSync(path, process.platform === 'win32'
    ? [
      '@echo off',
      'if not "%1"=="--version" exit /b 0',
      `for %%A in ("${countFile}") do set size=%%~zA`,
      `echo x>>"${countFile}"`,
      ...(options.slowFirstCall ? ['if "%size%"=="0" ping -n 5 127.0.0.1 >nul'] : []),
      `type "${versionFile}"`,
      '',
    ].join('\r\n')
    : [
      '#!/bin/sh',
      '[ "$1" = "--version" ] || exit 0',
      `size=$(wc -c < '${countFile}')`,
      `printf 'x\\n' >> '${countFile}'`,
      ...(options.slowFirstCall ? ['[ "$size" -eq 0 ] && sleep 4'] : []),
      `cat '${versionFile}'`,
      '',
    ].join('\n'), 'utf8');
  chmodSync(path, 0o755);
  return { path, versionFile, countFile };
}

describe('runtime version provenance', () => {
  it.each(['opencode', 'openpixo-agent', 'byok-opencode'])('probes the selected %s launch without a second PATH search', async (id) => {
    const selected = executable('selected', '1.18.35');
    const other = executable('other', '1.16.0');
    const def = AGENT_DEFS.find(candidate => candidate.id === id)!;
    const launch = await resolveAgentLaunchAsync(def, { OPENCODE_BIN: selected });
    const pinned = { ...launch, selectedPath: selected, launchPath: selected };
    const env = { OPENCODE_BIN: other };
    await expect(ensureDetectedRuntimeVersions(id, env, pinned))
      .resolves.toEqual({ invocable: true, agentCliVersion: '1.18.35' });
    await expect(ensureDetectedRuntimeVersions(id, env, { ...pinned, selectedPath: other, launchPath: other }))
      .resolves.toEqual({ invocable: true, agentCliVersion: '1.16.0' });
  });
  it.runIf(process.platform !== 'win32').each(['selected', 'picker'] as const)(
    'recovers a missing version cached by %s detection without a manual rescan', async (source) => {
      // Only Date is virtual: child-process completion remains real I/O.
      vi.useFakeTimers({ toFake: ['Date'] });
      const start = new Date('2026-09-15T00:00:00Z');
      vi.setSystemTime(start);
      const bin = executable('opencode', '');
      const root = join(bin, '..');
      const count = join(root, 'probes');
      const version = join(root, 'version');
      writeFileSync(version, '');
      writeFileSync(bin, `#!/bin/sh\nif [ "$1" = "--version" ]; then\n  printf x >> '${count}'\n  cat '${version}'\nfi\n`);
      const env = { OPENCODE_BIN: bin };
      if (source === 'picker') await detectAgent(AGENT_DEFS.find(def => def.id === 'opencode')!, env);
      else await ensureDetectedRuntimeVersions('opencode', env);
      expect(getDetectedRuntimeVersions('opencode')).toEqual({ invocable: true });
      writeFileSync(version, '1.18.18\n');
      vi.setSystemTime(start.getTime() + 4_999);
      await expect(ensureDetectedRuntimeVersions('opencode', env)).resolves.toEqual({ invocable: true });
      expect(readFileSync(count, 'utf8')).toBe('x');
      vi.setSystemTime(start.getTime() + 5_000);
      const results = await Promise.all(Array.from({ length: 4 }, () => ensureDetectedRuntimeVersions('opencode', env)));
      expect(results).toEqual(Array.from({ length: 4 }, () => ({ invocable: true, agentCliVersion: '1.18.18' })));
      expect(readFileSync(count, 'utf8')).toBe('xx');
      vi.setSystemTime(start.getTime() + 60_000);
      await ensureDetectedRuntimeVersions('opencode', env);
      expect(readFileSync(count, 'utf8')).toBe('xx');
    },
  );

  it.runIf(process.platform !== 'win32')('bounds repeated missing-version probes and keeps the CLI invocable', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    const bin = executable('opencode', '');
    const count = join(bin, '..', 'probes');
    writeFileSync(bin, `#!/bin/sh\nprintf x >> '${count}'\nexit 2\n`);
    const env = { OPENCODE_BIN: bin };
    for (const now of [0, 4_999, 5_000, 9_999, 10_000]) {
      vi.setSystemTime(now);
      await expect(ensureDetectedRuntimeVersions('opencode', env)).resolves.toEqual({ invocable: true });
      expect(readFileSync(count, 'utf8').length).toBe(Math.floor(now / 5_000) + 1);
    }
  });

  it('remembers the exact detected CLI version for later run telemetry', async () => {
    executable('claude', 'claude 9.8.7');

    const agents = await detectAgents();

    expect(agents.find((agent) => agent.id === 'claude')?.version).toBe('claude 9.8.7');
    expect(getDetectedRuntimeVersions('claude')).toEqual({
      invocable: true,
      agentCliVersion: 'claude 9.8.7',
    });
  });

  it('re-probes when the configured executable changes instead of reusing another binary scope', async () => {
    const first = executable('claude-first', 'claude 1.0.0');
    const second = executable('claude-second', 'claude 2.0.0');

    await expect(ensureDetectedRuntimeVersions('claude', { CLAUDE_BIN: first }))
      .resolves.toEqual({ invocable: true, agentCliVersion: 'claude 1.0.0' });
    await expect(ensureDetectedRuntimeVersions('claude', { CLAUDE_BIN: second }))
      .resolves.toEqual({ invocable: true, agentCliVersion: 'claude 2.0.0' });
  });

  // A probe that ran but read no version (a slow start while the agent list probes every CLI at
  // once) says nothing new about a binary whose version is already known. Replacing the known
  // version with "none" made a planning turn that started in the next five seconds drop
  // OpenCode's read-only guard, and with it the shell.
  it('keeps a known version when a later probe of the same binary reads none', async () => {
    const bin = versionFromFile('opencode');
    writeFileSync(bin.versionFile, '1.18.35\n');
    const env = { OPENCODE_BIN: bin.path };
    await expect(ensureDetectedRuntimeVersions('opencode', env))
      .resolves.toEqual({ invocable: true, agentCliVersion: '1.18.35' });

    writeFileSync(bin.versionFile, '');
    await detectAgent(AGENT_DEFS.find(def => def.id === 'opencode')!, env);

    expect(getDetectedRuntimeVersions('opencode')).toEqual({ invocable: true, agentCliVersion: '1.18.35' });
    await expect(ensureDetectedRuntimeVersions('opencode', env))
      .resolves.toEqual({ invocable: true, agentCliVersion: '1.18.35' });
  });

  it('asks a slow binary again with more time instead of starting the run without its version', async () => {
    const bin = versionFromFile('opencode', { slowFirstCall: true });
    writeFileSync(bin.versionFile, '1.18.35\n');

    await expect(ensureDetectedRuntimeVersions('opencode', { OPENCODE_BIN: bin.path }))
      .resolves.toEqual({ invocable: true, agentCliVersion: '1.18.35' });
    expect(readFileSync(bin.countFile, 'utf8').split(/\r?\n/).filter(Boolean)).toHaveLength(2);
  }, 20_000);

  it('retains invocability when version output is unavailable', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pixo-runtime-version-null-'));
    roots.push(root);
    const spawned = join(root, process.platform === 'win32' ? 'claude-spawned.cmd' : 'claude-spawned');
    writeFileSync(spawned, process.platform === 'win32' ? '@echo off\r\nexit /b 2\r\n' : '#!/bin/sh\nexit 2\n', 'utf8');
    chmodSync(spawned, 0o755);

    await expect(ensureDetectedRuntimeVersions('claude', { CLAUDE_BIN: spawned }))
      .resolves.toEqual({ invocable: true });
  });
});

// Runs a careless test file on a machine full of stand-in agents. The shared setup has
// to keep it away from all of them: from PATH, from the tool folders in the home folder,
// and from *_BIN settings and provider keys left in the shell.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { AGENT_PROGRAMS, reachesAgentOrProvider } from '../../../packages/metatool/src/agent-isolation.js';
import { resolveCodexConfigPath } from '../src/codex-config-normalize.js';
import { agentBinEnvKey } from '../src/runtimes/executables.js';
import { AGENT_DEFS } from '../src/runtimes/registry.js';

const daemonRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';

let machine: string;
let calls: string;

beforeEach(() => {
  machine = mkdtempSync(path.join(tmpdir(), 'pixo-stand-in-machine-'));
  calls = path.join(machine, 'calls.log');
});

afterEach(() => rmSync(machine, { recursive: true, force: true }));

/** Programs that answer to an agent's name, note that they were started, and do nothing else. */
function installStandIns(...folder: string[]): string {
  const dir = path.join(machine, ...folder);
  mkdirSync(dir, { recursive: true });
  const script = path.join(machine, 'stand-in.cjs');
  writeFileSync(script, `
const [program, ...args] = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(calls)}, program + ' ' + args.slice(0, 2).join(' ') + '\\n');
if (args.includes('--version')) console.log('1.0.0');
else process.exitCode = 1;
`);
  for (const program of AGENT_PROGRAMS) {
    const file = path.join(dir, windows ? `${program}.cmd` : program);
    writeFileSync(file, windows
      ? `@"${process.execPath}" "${script}" ${program} %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${script}" ${program} "$@"\n`);
    chmodSync(file, 0o755);
  }
  return dir;
}

/** Built from nothing, so a broken setup reaches the stand-ins and never a real program. */
function machineEnv(): NodeJS.ProcessEnv {
  const home = path.join(machine, 'home');
  const bin = installStandIns('bin');
  installStandIns('home', '.local', 'bin');
  installStandIns('home', '.opencode', 'bin');
  const roaming = path.dirname(installStandIns('home', 'AppData', 'Roaming', 'npm'));
  const local = path.join(home, 'AppData', 'Local');
  installStandIns('home', 'AppData', 'Local', 'agy', 'bin');
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const system = windows
    ? [path.join(systemRoot, 'System32'), systemRoot, path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0')]
    : ['/usr/bin', '/bin'];
  const program = (name: string) => path.join(bin, windows ? `${name}.cmd` : name);
  const kept = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'NUMBER_OF_PROCESSORS'];
  return {
    ...Object.fromEntries(kept.flatMap(name => process.env[name] ? [[name, process.env[name]]] : [])),
    PATH: [bin, path.dirname(process.execPath), ...system].join(path.delimiter),
    HOME: home, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: local,
    CODEX_BIN: program('codex'), CLAUDE_BIN: program('claude'), OPENCODE_BIN: program('opencode'), AGY_BIN: program('agy'),
    FAL_KEY: 'stand-in-key', PIXO_FAL_KEY: 'stand-in-key', OPENAI_API_KEY: 'stand-in-key',
  };
}

async function runProbe(env: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  const child = spawn(process.execPath, [
    path.join(daemonRoot, 'node_modules', 'vitest', 'vitest.mjs'), 'run',
    '-c', 'tests/fixtures/agent-isolation/vitest.config.ts', '--root', '.',
  ], { cwd: daemonRoot, env, windowsHide: true });
  let output = '';
  child.stdout.on('data', chunk => { output += String(chunk); });
  child.stderr.on('data', chunk => { output += String(chunk); });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { code, output };
}

const started = () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];

it('keeps runs, their automatic retry and connection tests away from the agents on this machine', async () => {
  const { code, output } = await runProbe(machineEnv());
  expect(started()).toEqual([]);
  expect(code, output).toBe(0);
}, 120_000);

// A run can repair the settings file of the Codex it starts, so a stand-in must not lead to the real one.
it('keeps the Codex settings of this machine out of reach', () => {
  const real = path.join(homedir(), '.codex');
  expect(path.relative(real, resolveCodexConfigPath())).toMatch(/^\.\.|^[A-Za-z]:/u);
});

it('covers every program and *_BIN setting in the runtime registry', () => {
  const programs = AGENT_DEFS.flatMap(def => [def.bin, ...(def.fallbackBins ?? [])]);
  expect(programs.filter(program => !AGENT_PROGRAMS.has(program))).toEqual([]);
  const settings = AGENT_DEFS.map(def => agentBinEnvKey(def.id));
  expect(settings.filter(name => !name || !reachesAgentOrProvider(name))).toEqual([]);
});

it('covers every key the media providers read from the environment', () => {
  const source = readFileSync(path.join(daemonRoot, 'src', 'media', 'config.ts'), 'utf8');
  const table = /const ENV_KEYS[^]*?\n\};?\r?\n/u.exec(source)?.[0] ?? '';
  const names = [...table.matchAll(/'([A-Z][A-Z0-9_]+)'/gu)].map(match => match[1]!);
  expect(names).toContain('FAL_KEY');
  expect(names.filter(name => !reachesAgentOrProvider(name))).toEqual([]);
});

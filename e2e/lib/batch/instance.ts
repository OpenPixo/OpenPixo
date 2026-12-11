// One isolated, headless OpenPixo daemon for one game.
//
// Isolation is by construction, not by convention:
// - its own tools-dev namespace and root, data dir, fake Windows profile and CODEX_HOME;
// - an allowlisted environment (no FAL_KEY, PIXO_FAL_KEY, cloud keys or the caller's PATH);
// - a PATH whose only agent CLI is this instance's replay shim, checked before start,
//   so the daemon's automatic retry cannot fall back to a real Codex, Claude Code or OpenCode;
// - the daemon alone: no web server, no desktop window.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REAL_AGENT_CLIS = ['codex', 'claude', 'opencode', 'opencode-cli', 'gemini', 'antigravity'];
const KEEP_ENV = ['SystemRoot', 'SYSTEMDRIVE', 'WINDIR', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
  'PROCESSOR_IDENTIFIER', 'PROCESSOR_LEVEL', 'PROCESSOR_REVISION', 'OS', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'ProgramData', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432', 'PUBLIC', 'ALLUSERSPROFILE',
  'USERNAME', 'USERDOMAIN', 'COMPUTERNAME'];

export type InstanceOptions = {
  /** Folder that holds everything this instance writes. */
  root: string;
  namespace: string;
  /** Replay bundle served by this instance's fake `codex`. */
  replayBundle: string;
};

export type Instance = {
  namespace: string;
  root: string;
  baseUrl: string;
  daemonPid: number | null;
  gamesDir: string;
  codexBin: string;
  replayState: string;
  startMs: number;
  stop: () => Promise<void>;
  memoryMb: () => number | null;
};

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

/** Every directory on PATH that holds a real agent CLI other than our shim. */
export function realAgentClisOnPath(path: string, allowedDir: string): string[] {
  const found: string[] = [];
  for (const dir of path.split(delimiter).filter(Boolean)) {
    if (resolve(dir) === resolve(allowedDir) || !existsSync(dir)) continue;
    let names: string[] = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const stem = name.toLowerCase().replace(/\.(exe|cmd|bat|ps1|js|mjs)$/, '');
      if (REAL_AGENT_CLIS.includes(stem)) found.push(join(dir, name));
    }
  }
  return found;
}

/** The checkout's pinned toolchain (AGENTS.md "Windows"), or the main checkout's for a worktree. */
function toolchainRoot(): string | null {
  const toolchain = join(REPO_ROOT, '.cache', 'toolchain', 'node_modules');
  const mainToolchain = resolve(REPO_ROOT, '..', '..', '..', '.cache', 'toolchain', 'node_modules');
  const base = existsSync(toolchain) ? toolchain : mainToolchain;
  return existsSync(base) ? base : null;
}

function toolchainBins(): string[] {
  const base = toolchainRoot();
  return base ? [join(base, 'node', 'bin'), join(base, '.bin')] : [dirname(process.execPath)];
}

/** tools-dev rebuilds stale workspace packages through pnpm; point it at the pinned one. */
function pnpmExecPath(): string | null {
  const base = toolchainRoot();
  const cjs = base ? join(base, 'pnpm', 'bin', 'pnpm.cjs') : null;
  if (cjs && existsSync(cjs)) return cjs;
  return process.env.npm_execpath ?? null;
}

export async function startInstance(options: InstanceOptions): Promise<Instance> {
  const root = resolve(options.root);
  const home = join(root, 'home');
  const data = join(root, 'data');
  const codexBinDir = join(root, 'codexbin');
  const replayState = join(root, 'replay-state');
  const gamesDir = join(root, 'games');
  for (const dir of [join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local', 'Temp'), join(home, '.codex'), data, codexBinDir, replayState, gamesDir]) {
    mkdirSync(dir, { recursive: true });
  }
  const codexBin = join(codexBinDir, 'codex.cmd');
  const replayScript = join(REPO_ROOT, 'e2e', 'lib', 'batch', 'replay-codex.ts');
  writeFileSync(codexBin, `@echo off\r\n"${process.execPath}" "${replayScript}" --bundle "${resolve(options.replayBundle)}" --state "${replayState}" %*\r\n`);

  const sys = process.env.SystemRoot ?? 'C:\\Windows';
  const path = [codexBinDir, ...toolchainBins(), join(sys, 'System32'), sys, join(sys, 'System32', 'Wbem'),
    join(sys, 'System32', 'WindowsPowerShell', 'v1.0'), 'C:\\Program Files\\Git\\cmd'].join(delimiter);
  const leaks = realAgentClisOnPath(path, codexBinDir);
  if (leaks.length > 0) throw new Error(`refusing to start: real agent CLIs reachable on PATH: ${leaks.join(', ')}`);

  const env: Record<string, string> = {};
  for (const key of KEEP_ENV) if (process.env[key]) env[key] = process.env[key]!;
  Object.assign(env, {
    PATH: path,
    USERPROFILE: home, HOME: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
    APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    TEMP: join(home, 'AppData', 'Local', 'Temp'), TMP: join(home, 'AppData', 'Local', 'Temp'),
    PIXO_DATA_DIR: data,
    PIXO_MEDIA_CONFIG_DIR: data,
    PIXO_AGENT_HOME: home,
    PIXO_RELEASE_CHANNEL: 'development',
    CODEX_HOME: join(home, '.codex'),
    CODEX_BIN: codexBin,
  });
  const pnpm = pnpmExecPath();
  if (pnpm) env.npm_execpath = pnpm;
  if (process.env.npm_config_store_dir) env.npm_config_store_dir = process.env.npm_config_store_dir;

  const port = await freePort();
  const toolsDev = join(REPO_ROOT, 'tools', 'dev', 'bin', 'tools-dev.mjs');
  const common = ['--namespace', options.namespace, '--tools-dev-root', join(root, 'tools-dev'), '--json'];
  const started = Date.now();
  const { stdout } = await execFileAsync(process.execPath, [toolsDev, 'start', 'daemon', '--daemon-port', String(port), ...common],
    { cwd: REPO_ROOT, env, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  const startMs = Date.now() - started;
  const result = JSON.parse(stdout.slice(stdout.indexOf('{'))) as { daemon?: { pid?: number; status?: { url?: string; pid?: number } } };
  const baseUrl = (result.daemon?.status?.url ?? `http://127.0.0.1:${port}`).replace(/\/$/, '');
  const daemonPid = result.daemon?.status?.pid ?? result.daemon?.pid ?? null;

  return {
    namespace: options.namespace, root, baseUrl, daemonPid, gamesDir, codexBin, replayState, startMs,
    stop: async () => {
      await execFileAsync(process.execPath, [toolsDev, 'stop', 'daemon', ...common], { cwd: REPO_ROOT, env, timeout: 60_000 }).catch(() => undefined);
    },
    memoryMb: () => {
      if (!daemonPid) return null;
      try {
        const csv = execFileSync('tasklist', ['/FI', `PID eq ${daemonPid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
        const kb = /"([\d,.\s]+) K"/.exec(csv)?.[1]?.replace(/[^\d]/g, '');
        return kb ? Math.round(Number(kb) / 1024) : null;
      } catch { return null; }
    },
  };
}

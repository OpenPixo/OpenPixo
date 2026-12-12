// One isolated, headless OpenPixo daemon for one game.
//
// Isolation is by construction, not by convention:
// - its own tools-dev namespace and root, data dir, fake Windows profile and CODEX_HOME;
// - an allowlisted environment (no FAL_KEY, PIXO_FAL_KEY, cloud keys or the caller's PATH);
// - a PATH whose only agent CLI is this instance's shim (a replay, or with `realCodex` the
//   owner's Codex), checked before start, so the daemon's automatic retry cannot reach
//   any other real Codex, Claude Code or OpenCode;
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
  replayBundle?: string;
  /**
   * Real Codex instead of a replay: the owner's own `codex` command and ~/.codex login.
   * Spends the owner's quota; only `batch-run.ts --real` sets it.
   */
  realCodex?: { command: string; codexHome: string };
  /**
   * Also start the web server and a hidden desktop window, which `pixo game playtest` needs to
   * capture the game. Without them a real agent cannot check its own screen.
   */
  desktop?: boolean;
};

export type Instance = {
  namespace: string;
  root: string;
  baseUrl: string;
  daemonPid: number | null;
  gamesDir: string;
  codexBin: string;
  codexHome: string;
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
  const codexHome = options.realCodex ? options.realCodex.codexHome : join(home, '.codex');
  if (options.realCodex) {
    if (!existsSync(options.realCodex.command)) throw new Error(`real codex command not found: ${options.realCodex.command}`);
    writeFileSync(codexBin, `@echo off\r\n@"${options.realCodex.command}" %*\r\n`);
  } else {
    if (!options.replayBundle) throw new Error('an instance needs a replay bundle or realCodex');
    const replayScript = join(REPO_ROOT, 'e2e', 'lib', 'batch', 'replay-codex.ts');
    writeFileSync(codexBin, `@echo off\r\n"${process.execPath}" "${replayScript}" --bundle "${resolve(options.replayBundle)}" --state "${replayState}" %*\r\n`);
  }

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
    CODEX_HOME: codexHome,
    CODEX_BIN: codexBin,
  });
  const pnpm = pnpmExecPath();
  if (pnpm) env.npm_execpath = pnpm;
  if (process.env.npm_config_store_dir) env.npm_config_store_dir = process.env.npm_config_store_dir;

  const port = await freePort();
  const toolsDev = join(REPO_ROOT, 'tools', 'dev', 'bin', 'tools-dev.mjs');
  // The web app's Next build folder must sit inside the workspace, so with the desktop the
  // namespace lives under tools-dev's default root in this checkout's ignored .tmp/.
  const common = ['--namespace', options.namespace, ...(options.desktop ? [] : ['--tools-dev-root', join(root, 'tools-dev')]), '--json'];
  const started = Date.now();
  // --parent-pid: the apps stop with this runner, so a killed batch leaves no daemon behind.
  const target = options.desktop ? ['--web-port', String(await freePort())] : ['daemon'];
  const { stdout } = await execFileAsync(process.execPath, [toolsDev, 'start', ...target, '--daemon-port', String(port), '--parent-pid', String(process.pid), ...common],
    { cwd: REPO_ROOT, env, timeout: options.desktop ? 600_000 : 180_000, maxBuffer: 16 * 1024 * 1024 });
  const startMs = Date.now() - started;
  const result = JSON.parse(stdout.slice(stdout.indexOf('{'))) as { daemon?: { pid?: number; status?: { url?: string; pid?: number } } };
  const baseUrl = (result.daemon?.status?.url ?? `http://127.0.0.1:${port}`).replace(/\/$/, '');
  const daemonPid = result.daemon?.status?.pid ?? result.daemon?.pid ?? null;

  return {
    namespace: options.namespace, root, baseUrl, daemonPid, gamesDir, codexBin, codexHome, replayState, startMs,
    stop: async () => {
      await execFileAsync(process.execPath, [toolsDev, 'stop', ...(options.desktop ? [] : ['daemon']), ...common], { cwd: REPO_ROOT, env, timeout: 60_000 }).catch(() => undefined);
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

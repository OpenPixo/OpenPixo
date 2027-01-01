import { spawn, type ChildProcess } from 'node:child_process';
import { packageManagerPathEnv } from './node-locate.js';
import { stopGameProcess, superviseGameProcess } from './process.js';
import { randomUUID } from 'node:crypto';
import { mkdir, realpath, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCommandInvocation } from '@openpixo/platform';
import type { EngineCommand, EngineProfile, GameInstallDepsResult, GameRunStatus } from '@openpixo/contracts';
import { gameLocalUrl } from './verify.js';
import { godotNeedsImport, rememberGodotImport } from './godot-import.js';
import { missingGameToolGuidance } from './verify-tools.js';
import { withEnv } from './child-env.js';
import { projectCommandEnv } from '../daemon-mode-env.js';
import { gameCommandScript, gameDependenciesInstalled, lastScriptCommand, prepareGameDependencyInstall, resolveGameCommandDirectory } from './install-deps.js';
import { playsBeforeInstall, startInstantServer, warmUpDevServer, type InstantServer } from './instant-server.js';
import { liveViteConfig } from './live-page.js';
import { GameRunPorts, isListening, loopbackPort } from './run-ports.js';
import { resolveSafeReal } from '../projects.js';
import type { InstantPackages } from './templates.js';

export const GAME_RUN_LOG_LIMIT = 64 * 1024;
const GAME_RUN_STOP_TIMEOUT_MS = 5000;
const MAX_PORTS_TRIED = 10;
/**
 * After touching a run's changes, how long a dev server gets to take them in before a view
 * reloads the game: a watcher event and its invalidation take milliseconds, and a bundler
 * that rebuilds holds requests until it is done.
 */
export const GAME_RUN_REFRESH_SETTLE_MS = 500;

/** What a game needs to play while its packages are installed; see `instant-server.ts`. */
export interface InstantGame {
  packages: InstantPackages;
  /** Calls back with the project's changed files, relative to its folder with `/`. */
  watch: (onChange: (file: string) => void) => () => unknown;
  /** Installs the game's packages, joining an install that is already under way. */
  install: () => Promise<GameInstallDepsResult>;
  /** See `GameRunStatus.midChange`. */
  midChange?: () => Promise<boolean>;
}

export interface GameRunContext {
  profile: EngineProfile;
  projectDir: string;
  resolveTool: (id: string) => string | null | Promise<string | null>;
  instant?: InstantGame | null;
  /** Where the game's own server reads its `GameRunStatus`, for the page that asks whether to load what is there now (`live-page.ts`). */
  statusUrl?: string;
}

interface RunEntry {
  state: GameRunStatus;
  /** `GameRunContext.statusUrl`. */
  statusUrl?: string | undefined;
  /** The game's folder, resolved; the only place `refresh` touches. */
  projectDir?: string;
  log: Buffer;
  logFile?: string;
  logWrite?: Promise<void>;
  logDirty: boolean;
  launch?: Promise<void>;
  /** Plays the game until its own server does; the run's address for as long as it runs. */
  instant?: InstantServer;
  child?: ChildProcess;
  /** Taken just before `spawn`: stopping the tree never touches a process older than this. */
  spawnedAtMs?: number;
  closed?: Promise<void>;
  stopRequested: boolean;
  stop?: Promise<void>;
  cleanup?: Promise<void>;
  startupTimer?: ReturnType<typeof setTimeout>;
  /** How often in a row the game's own server was started again after it died. */
  restarts?: number;
}

/** A server that dies more often than this, never having run for `STEADY_RUN_MS`, is broken, and the user is told so. */
const MAX_RESTARTS = 3;
const STEADY_RUN_MS = 60_000;

/**
 * Whether a game whose server died under it may be started again. On Windows Vite dies with "EBUSY … watch" when it
 * looks at a file that is just being written, which an agent at work does all the time.
 */
function mayRestart(entry: RunEntry, ranMs: number): boolean {
  entry.restarts = (ranMs >= STEADY_RUN_MS ? 0 : entry.restarts ?? 0) + 1;
  return entry.restarts <= MAX_RESTARTS;
}

/** Require a URL terminator so a port split across stdout chunks is never accepted. */
export function gameRunUrlFromOutput(output: string, expectedPort?: number): string | null {
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  for (const match of plain.matchAll(/http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/[^\s<>"']*)?(?=\s)/g)) {
    const local = gameLocalUrl(match[0]);
    if (local && (expectedPort === undefined || Number(new URL(local).port || 80) === expectedPort)) return local;
  }
  return null;
}

/**
 * Ports a server's output names as its own, except the one it was given: from a web address
 * first, then from a line such as "listening on port 3000". Like the address above, a number
 * counts only once something follows it, so a port split across chunks is never misread.
 */
export function gamePortsFromOutput(output: string, givenPort: number): number[] {
  const lines = output.replace(/\x1b\[[0-9;]*m/g, '').split(/(?<=\n)/u).filter(line => !/in use|EADDRINUSE|debugger|\u5360\u7528/iu.test(line));
  const ports = [
    /https?:\/\/(?:localhost|\[[\da-f:]*\]|\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})(?=\D)/giu,
    /(?:\bport\b|\u7aef\u53e3)\D{0,4}(\d{3,5})(?=\D)/giu,
    /\b(?:listening|running|started|serving)\b[^\n]{0,40}?(?::|\bon )(\d{3,5})(?=\D)/giu,
  ].flatMap(pattern => lines.flatMap(line => [...line.matchAll(pattern)].map(match => Number(match[1]))));
  return [...new Set(ports)].filter(port => port > 0 && port < 65_536 && port !== givenPort);
}

/**
 * The first of `ports` that is really open, so that one the game only mentioned is not reported
 * as its own. None when `givenPort` is open: then the game is where it should be and only did
 * not say so.
 */
async function openedInstead(givenPort: number, ports: readonly number[]): Promise<number | undefined> {
  const [given, ...others] = await Promise.all([givenPort, ...ports].map(isListening));
  return given ? undefined : ports[others.indexOf(true)];
}

/** Why a server that never reported the address it was given was stopped, and what to change in the game. */
function startupFailure(givenPort: number, openedPort: number | undefined, timeoutMs: number): Pick<GameRunStatus, 'message' | 'expectedPort' | 'actualPort'> & {
  reasonCode: 'WRONG_PORT' | 'START_TIMEOUT'; message: string;
} {
  if (openedPort !== undefined) return { reasonCode: 'WRONG_PORT', expectedPort: givenPort, actualPort: openedPort,
    message: `The game started on port ${openedPort}, but OpenPixo gave it port ${givenPort} and only opens that one, so it stopped the server. Make the game's server listen on process.env.PORT, then run it again.` };
  return { reasonCode: 'START_TIMEOUT',
    message: `The game's server did not report an address on port ${givenPort}, the port OpenPixo gave it, within ${timeoutMs / 1000} seconds, so it was stopped. Check its output for errors. `
      + `If there are none, make the server listen on process.env.PORT and print its address (http://127.0.0.1:${givenPort}/) once it is ready, then run it again.` };
}

/** Forward flags only to a known server. Custom servers receive HOST and PORT in the environment. `viteConfig` is what `liveViteConfig` gives. */
export function gameWebServerArgs(script: string, argv: readonly string[], port: number, viteConfig: string | null = null): string[] {
  const args = argv.slice(1);
  const direct = lastScriptCommand(script);
  const vite = /^vite(?:\s|$)/u.test(direct);
  const next = /^next\s+(?:dev|start)(?:\s|$)/u.test(direct);
  if (!vite && !next && !/^(?:webpack(?:-dev-server|\s+serve)|parcel|astro\s+(?:dev|preview))(?:\s|$)/u.test(direct)) return args;
  if (argv[0] === 'npm' && !args.includes('--')) args.push('--');
  args.push(next ? '--hostname' : '--host', '127.0.0.1', '--port', String(port));
  if (vite) args.push('--strictPort');
  if (viteConfig) args.push('--configLoader', 'native', '--config', viteConfig);
  return args;
}

/** Owns project processes until their pipes close; neither commands nor argv come from HTTP. */
export class GameRunManager {
  private readonly entries = new Map<string, RunEntry>();
  private readonly ports: GameRunPorts;
  private disposed = false;

  constructor(private readonly dataDir: string, private readonly onRunning?: (projectId: string, state: GameRunStatus) => void) {
    this.ports = new GameRunPorts(path.join(dataDir, 'game-run-ports.json'));
  }

  status(projectId: string): GameRunStatus {
    const entry = this.entries.get(projectId);
    return entry ? { ...entry.state, ...(entry.state.logRef ? { logTail: entry.log.toString('utf8').replace(/\x1b\[[0-9;]*m/g, '') } : {}) } : { status: 'idle' };
  }

  log(projectId: string, ref: string): string | null {
    const entry = this.entries.get(projectId);
    return entry?.state.logRef === ref ? entry.log.toString('utf8') : null;
  }

  async start(projectId: string, prepare: () => Promise<GameRunContext>): Promise<GameRunStatus> {
    if (this.disposed) return { status: 'failed', reasonCode: 'START_FAILED', message: 'The daemon is shutting down' };
    const previous = this.entries.get(projectId);
    if (previous && (previous.state.status === 'starting' || previous.state.status === 'running' || previous.child || previous.stop || previous.cleanup)) return this.status(projectId);
    const entry: RunEntry = { state: { status: 'starting' }, log: Buffer.alloc(0), logDirty: false, stopRequested: false };
    this.entries.set(projectId, entry);
    entry.launch = this.launch(projectId, entry, prepare);
    await entry.launch;
    return this.status(projectId);
  }

  async stop(projectId: string): Promise<GameRunStatus> {
    const entry = this.entries.get(projectId);
    if (!entry) return { status: 'idle' };
    entry.stopRequested = true;
    clearTimeout(entry.startupTimer);
    entry.stop ??= (async () => {
      await entry.launch;
      await entry.instant?.close();
      await entry.cleanup;
      if (entry.child) {
        await this.cleanupTree(entry);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([entry.closed, new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Game process descendants did not stop')), GAME_RUN_STOP_TIMEOUT_MS);
          })]);
        } finally { clearTimeout(timer); }
      }
      if (entry.state.status === 'starting' || entry.state.status === 'running') entry.state = { ...entry.state, status: 'exited', exitedAt: Date.now(), exitCode: null };
      await entry.logWrite;
    })().finally(() => { delete entry.stop; });
    await entry.stop;
    return this.status(projectId);
  }

  /**
   * Makes a running web game serve what an agent run changed (D4). A dev server keeps the
   * modules it has read until its watcher reports a change, and on Windows a write can go
   * unreported: the module stays old while the file on disk is new. Setting each changed
   * file's modification time to now gives every watching server (Vite, webpack, Parcel, a
   * custom one) a fresh change to see, without restarting it or knowing which it is. Content
   * is never touched. When the server has had time to take the changes in, `refreshedAt`
   * tells a view showing the game that there is a newer one (`live-page.ts` for who is playing).
   * A file written before the server started cannot have been missed, so it is left alone.
   * `files` are relative to the game's folder; anything outside it, linked or gone is skipped.
   */
  async refresh(projectId: string, files: readonly string[], now = new Date()): Promise<boolean> {
    const entry = this.entries.get(projectId);
    const root = entry?.projectDir;
    const live = () => this.entries.get(projectId) === entry && entry?.state.status === 'running' && !!entry.state.url && !entry.stopRequested;
    if (!entry || !root || !live() || !files.length) return false;
    let filesChangedAt = 0;
    for (const file of new Set(files)) {
      try {
        const target = await resolveSafeReal(root, file);
        // Unlike the modification time, this one is new in a file that was copied here.
        const info = await stat(target), { ctimeMs } = info;
        filesChangedAt = Math.max(filesChangedAt, ctimeMs);
        if (info.isFile() && ctimeMs >= (entry.state.startedAt ?? 0)) await utimes(target, now, now);
      } catch { filesChangedAt = now.getTime(); /* Outside the game, linked, deleted or busy: nothing a touch can do. */ }
    }
    await new Promise(resolve => setTimeout(resolve, GAME_RUN_REFRESH_SETTLE_MS).unref());
    if (!live()) return false;
    entry.state = { ...entry.state, filesChangedAt, refreshedAt: Math.max(Date.now(), (entry.state.refreshedAt ?? 0) + 1) };
    return true;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.all([...this.entries.keys()].map(id => this.stop(id)));
  }

  private append(entry: RunEntry, chunk: Buffer | string): void {
    entry.log = Buffer.concat([entry.log, Buffer.from(chunk)]).subarray(-GAME_RUN_LOG_LIMIT);
    if (!entry.logFile) return;
    entry.logDirty = true;
    if (!entry.logWrite) {
      entry.logWrite = (async () => {
        while (entry.logDirty) { entry.logDirty = false; await writeFile(entry.logFile!, entry.log); }
      })().catch(() => {}).finally(() => { delete entry.logWrite; });
    }
  }

  private fail(entry: RunEntry, reasonCode: NonNullable<GameRunStatus['reasonCode']>, message: string,
    ports: Pick<GameRunStatus, 'expectedPort' | 'actualPort'> = {}): void {
    entry.state = { ...entry.state, ...ports, status: 'failed', reasonCode, message, exitedAt: Date.now() };
    this.append(entry, `\n${message}\n`);
  }

  private markRunning(projectId: string, entry: RunEntry, url?: string): void {
    entry.state = { ...entry.state, status: 'running', ...(url ? { url } : {}) };
    clearTimeout(entry.startupTimer);
    // A record write must never fail a healthy process or escape a stdout callback.
    try { this.onRunning?.(projectId, { ...entry.state }); }
    catch { this.append(entry, '\nCould not save the game readiness record.\n'); }
  }

  private async launch(projectId: string, entry: RunEntry, prepare: () => Promise<GameRunContext>): Promise<void> {
    try {
      const { profile, projectDir: inputDir, resolveTool, instant, statusUrl } = await prepare();
      entry.statusUrl = statusUrl;
      entry.state.engine = profile.engine;
      if (entry.stopRequested) { entry.state.status = 'exited'; return; }
      // Godot 3 profiles expose the engine tool through check; run it with fixed main-scene arguments.
      const command = profile.commands.run ?? (profile.engine === 'godot' ? profile.commands.check : undefined);
      const web = ['phaser', 'threejs', 'web-generic'].includes(profile.engine);
      if ((!web && profile.engine !== 'godot') || !command?.argv[0]) {
        this.fail(entry, 'UNSUPPORTED_ENGINE', 'Running this engine is not supported'); return;
      }
      const projectDir = await realpath(inputDir);
      entry.projectDir = projectDir;
      const cwd = await resolveGameCommandDirectory(projectDir, command.cwd);
      if (web && instant && !await gameDependenciesInstalled(cwd) && await playsBeforeInstall(cwd, instant.packages)) {
        await this.launchInstant(projectId, entry, { command, cwd, projectDir, instant, resolveTool }); return;
      }
      let tool = command.argv[0];
      let executable: string | null | undefined;
      if (web) {
        const { executable: installExecutable, argv: _argv, node: _node, status: _status, ...dependencies } = await prepareGameDependencyInstall(cwd, resolveTool);
        entry.state = { ...entry.state, ...dependencies };
        if (dependencies.reasonCode) {
          this.fail(entry, dependencies.reasonCode, dependencies.message ?? 'Required package tools are missing'); return;
        }
        tool = dependencies.packageManager!;
        executable = installExecutable;
        if (!await gameDependenciesInstalled(cwd)) {
          this.fail(entry, 'DEPENDENCIES_MISSING', 'Project dependencies are missing. Install them before running the game.');
          return;
        }
      }
      executable ??= await resolveTool(tool);
      if (!executable) {
        this.fail(entry, 'MISSING_TOOL', `Required game tool is missing: ${tool}`);
        entry.state.missingToolGuidance = missingGameToolGuidance([tool]); return;
      }
      const game = { command, cwd, tool, executable, web };
      if (!web && profile.commands.check && await godotNeedsImport(cwd)) await this.importThenStart(projectId, entry, profile.commands.check, game);
      else await this.startCommand(projectId, entry, game);
    } catch (error) { await entry.instant?.close(); this.fail(entry, 'START_FAILED', error instanceof Error ? error.message : String(error)); }
  }

  /** The port the game is opened on. When another program has the usual one, the run says why the saves are not there. */
  private async gamePort(projectId: string, entry: RunEntry): Promise<number> {
    const { port, usualTaken } = await this.ports.take(projectId);
    if (usualTaken !== undefined) {
      entry.state = { ...entry.state, usualAddressTaken: true };
      this.append(entry, `Another program uses port ${usualTaken}, on which this game is usually opened. This run is on port ${port}, where its earlier saves do not show.\n`);
    }
    return port;
  }

  private async openLog(entry: RunEntry): Promise<string> {
    const logRef = randomUUID();
    const logDir = path.join(this.dataDir, 'logs', 'game-runs');
    await mkdir(logDir, { recursive: true });
    entry.logFile = path.join(logDir, `${logRef}.log`);
    await writeFile(entry.logFile, '');
    return logRef;
  }

  /**
   * Plays the game from its own files at once and moves it to its dev server when its
   * packages are there. The address stays the same, so the game keeps its saves, and the page
   * on screen keeps playing; the next load of it comes from the dev server.
   */
  private async launchInstant(projectId: string, entry: RunEntry, { command, cwd, projectDir, instant, resolveTool }: {
    command: EngineCommand; cwd: string; projectDir: string; instant: InstantGame; resolveTool: GameRunContext['resolveTool'];
  }): Promise<void> {
    const folder = path.relative(projectDir, cwd).split(path.sep).join('/');
    entry.instant = await startInstantServer({ port: await this.gamePort(projectId, entry), root: cwd, packages: instant.packages, midChange: instant.midChange, log: line => this.append(entry, `${line}\n`),
      watch: onChange => instant.watch(file => {
        if (!folder) onChange(file);
        else if (file.startsWith(`${folder}/`)) onChange(file.slice(folder.length + 1));
      }) });
    const logRef = await this.openLog(entry);
    if (entry.stopRequested) { entry.state.status = 'exited'; return; }
    entry.state = { ...entry.state, startedAt: Date.now(), logRef };
    this.append(entry, 'Playing from the game files while the packages are installed.\n');
    this.markRunning(projectId, entry, entry.instant.url);
    void (async () => {
      const installed = await instant.install();
      if (entry.stopRequested) return;
      if (installed.status !== 'installed') {
        this.append(entry, `${installed.logTail ?? ''}\nThe packages were not installed (${installed.message ?? installed.reasonCode}). The game keeps playing, and the next run tries again.\n`);
        return;
      }
      const { executable, packageManager } = await prepareGameDependencyInstall(cwd, resolveTool);
      if (!executable || !packageManager) return;
      await this.startCommand(projectId, entry, { command, cwd, tool: packageManager, executable, web: true });
    })().catch(error => this.append(entry, `\n${error instanceof Error ? error.message : String(error)}\n`));
  }

  /**
   * Lets Godot import the game's files before it starts. The running game reads its pictures and
   * sounds from that import: a copied game had none, and an undone picture stayed on screen.
   * A failed import is in the log, and the game starts as far as it can.
   */
  private async importThenStart(projectId: string, entry: RunEntry, check: EngineCommand, game: Parameters<GameRunManager['startCommand']>[2]): Promise<void> {
    const logRef = await this.openLog(entry);
    if (entry.stopRequested) { entry.state.status = 'exited'; return; }
    entry.state = { ...entry.state, startedAt: Date.now(), logRef };
    this.append(entry, 'Importing the game files...\n');
    const child = this.spawn(entry, { executable: game.executable, argv: check.argv.slice(1), cwd: game.cwd, windowsHide: true });
    const startedAt = entry.spawnedAtMs!;
    const imported = new Promise<number | null>(resolve => child.once('close', resolve));
    entry.closed = imported.then(() => { delete entry.child; clearTimeout(entry.startupTimer); });
    for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (chunk: Buffer) => this.append(entry, chunk));
    await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    if (entry.stopRequested) return;
    entry.startupTimer = setTimeout(() => {
      void this.cleanupTree(entry).catch(error => this.append(entry, `\nCould not stop the import: ${String(error)}\n`));
    }, check.timeoutMs);
    entry.startupTimer.unref();
    void (async () => {
      const exitCode = await imported;
      await entry.closed;
      if (entry.stopRequested) return;
      if (exitCode === 0) await rememberGodotImport(game.cwd, startedAt);
      else this.append(entry, `\nThe import did not finish (${exitCode ?? 'signal'}). Pictures or sounds may be missing.\n`);
      await this.startCommand(projectId, entry, game);
    })().catch(error => this.fail(entry, 'START_FAILED', error instanceof Error ? error.message : String(error)));
  }

  /** One process of the run. Stopping the run ends it with everything it started. */
  private spawn(entry: RunEntry, { executable, argv, cwd, windowsHide, env = {} }: {
    executable: string; argv: string[]; cwd: string; windowsHide: boolean; env?: NodeJS.ProcessEnv;
  }): ChildProcess {
    const invocation = createCommandInvocation({ command: executable, args: argv });
    entry.spawnedAtMs = Date.now();
    const child = spawn(invocation.command, invocation.args, {
      cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      env: withEnv(projectCommandEnv(process.env), { ...packageManagerPathEnv(executable), PIXO_DATA_DIR: this.dataDir, ...env }),
    });
    superviseGameProcess(child, entry.spawnedAtMs, invocation.command, this.dataDir);
    entry.child = child;
    return child;
  }

  /** Starts the game's own command. A game that already plays keeps playing, whatever becomes of this command. */
  private async startCommand(projectId: string, entry: RunEntry, game: {
    command: EngineCommand; cwd: string; tool: string; executable: string; web: boolean;
  }, samePort?: number): Promise<void> {
    const { command, cwd, tool, executable, web } = game;
    const { instant } = entry;
    // Behind a game that already plays, the dev server's own port is not the one the game is opened on.
    const port = !web ? undefined : samePort ?? (instant ? await loopbackPort() : await this.gamePort(projectId, entry));
    if (entry.stopRequested) { entry.state.status = 'exited'; return; }
    const script = web ? await gameCommandScript(cwd, command) : '';
    if (entry.stopRequested) { entry.state.status = 'exited'; return; }
    const argv = web ? gameWebServerArgs(script, [tool, ...command.argv.slice(1)], port!, await liveViteConfig(cwd, script, this.dataDir)) : ['--path', cwd];
    if (entry.stopRequested) { entry.state.status = 'exited'; return; }
    if (!entry.logFile) {
      const logRef = await this.openLog(entry);
      if (entry.stopRequested) { entry.state.status = 'exited'; return; }
      entry.state = { ...entry.state, startedAt: Date.now(), logRef };
    }
    // Only hide console windows for web dev servers; on Windows `windowsHide: true` passes SW_HIDE and hides Godot's GUI window.
    const child = this.spawn(entry, { executable, argv, cwd, windowsHide: web, ...(web ? { env: { HOST: '127.0.0.1', PORT: String(port), ...(entry.statusUrl ? { PIXO_GAME_STATUS_URL: entry.statusUrl } : {}) } } : {}) });
    child.once('exit', () => {
      clearTimeout(entry.startupTimer);
      if (!entry.stopRequested) void this.cleanupTree(entry).catch(error => this.append(entry, `\nCould not stop game descendants: ${String(error)}\n`));
    });
    entry.closed = new Promise(resolve => {
      child.once('close', code => {
        delete entry.child;
        clearTimeout(entry.startupTimer);
        if (instant && !instant.handedOver && !entry.stopRequested) {
          this.append(entry, `\nThe dev server ended (${code ?? 'signal'}). The game keeps playing from its files.\n`);
        } else if (ready && web && code !== 0 && !entry.stopRequested && entry.state.status === 'running' && mayRestart(entry, Date.now() - readyAt)) {
          this.append(entry, `\nThe game's server ended (${code ?? 'signal'}); starting it again.\n`);
          entry.state = { ...entry.state, status: 'starting' };
          void (async () => {
            await entry.cleanup;
            await this.startCommand(projectId, entry, game, port);
          })().catch(error => this.fail(entry, 'START_FAILED', error instanceof Error ? error.message : String(error)));
        } else {
          entry.state.exitCode = code;
          if (entry.state.status !== 'failed') {
            if (entry.stopRequested || code === 0) entry.state = { ...entry.state, status: 'exited', exitedAt: Date.now(), exitCode: code };
            else this.fail(entry, 'PROCESS_EXITED', `Game process exited (${code ?? 'signal'})`);
          }
          void instant?.close();
        }
        resolve();
      });
    });
    let urlTail = '';
    let ready = !web;
    let readyAt = 0;
    /** Ports the server named that are not the one it was given; looked at only when it is given up on. */
    const otherPorts = new Set<number>();
    const output = (chunk: Buffer) => {
      this.append(entry, chunk);
      if (ready || entry.stopRequested || !(instant || entry.state.status === 'starting')) return;
      urlTail = (urlTail + chunk.toString('utf8')).slice(-8192);
      const url = gameRunUrlFromOutput(urlTail, port);
      if (!url) { for (const other of gamePortsFromOutput(urlTail, port!)) otherPorts.add(other); return; }
      ready = true;
      readyAt = Date.now();
      clearTimeout(entry.startupTimer);
      if (!instant || instant.handedOver) { this.markRunning(projectId, entry, instant?.url ?? url); return; }
      void warmUpDevServer(url).then(() => { if (entry.child === child && !entry.stopRequested) instant.handOver(url); });
    };
    child.stdout!.on('data', output);
    child.stderr!.on('data', output);
    await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    if (entry.stopRequested) return;
    if (!web && entry.state.status === 'starting') this.markRunning(projectId, entry);
    else if (!ready && (instant || entry.state.status === 'starting')) {
      const giveUp = (openedPort?: number) => {
        // While a port was tried, the server may have reported its address, ended or been stopped.
        if (ready || entry.stopRequested || entry.child !== child) return;
        const { reasonCode, message, ...ports } = startupFailure(port!, openedPort, command.timeoutMs);
        if (instant) this.append(entry, `\n${message}\n`); else this.fail(entry, reasonCode, message, ports);
        void this.cleanupTree(entry).catch(error => this.append(entry, `\nCould not stop game process: ${String(error)}\n`));
      };
      entry.startupTimer = setTimeout(() => {
        if (otherPorts.size) void openedInstead(port!, [...otherPorts].slice(0, MAX_PORTS_TRIED)).then(giveUp); else giveUp();
      }, command.timeoutMs);
      entry.startupTimer.unref();
    }
  }

  private async cleanupTree(entry: RunEntry): Promise<void> {
    if (!entry.child) return;
    entry.cleanup ??= stopGameProcess(entry.child, entry.spawnedAtMs!).finally(() => { delete entry.cleanup; });
    await entry.cleanup;
  }
}

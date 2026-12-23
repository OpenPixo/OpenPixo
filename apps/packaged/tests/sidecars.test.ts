import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, posix } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { SidecarStamp } from '@openpixo/sidecar';
import { APP_KEYS } from '@openpixo/sidecar-proto';

import {
  buildPackagedDaemonEnv,
  resolvePackagedBundledNodeDir,
  resolvePackagedChildBaseEnv,
  resolvePackagedPathEnv,
  type PackagedDaemonEnvOptions,
} from '../src/child-env.js';
import {
  observeDaemonExit,
  closeManagedChild,
  createPackagedSidecarSpawnOptions,
  createRestartPolicy,
  createWebSidecarSupervisor,
  openLog,
  packagedChildStamp,
  registerPackagedWebUrl,
  retireExistingSidecar,
  retireExistingSidecars,
  assertDaemonOnReservedPort,
  reservePackagedDaemonPort,
  resolveDaemonStatusTimeoutMs,
  resolvePackagedElectronNodeCommand,
  resolvePackagedSupervisorCommand,
  waitForStatus,
} from '../src/sidecars.js';
import type { PackagedNamespacePaths } from '../src/paths.js';

function slashPath(value: string): string {
  return value.replaceAll('\\', '/');
}

function testStamp(app: "daemon" | "web" = APP_KEYS.DAEMON): SidecarStamp {
  return { app, channel: "stable", mode: "runtime", namespace: "test", source: "openpixo-packaged" };
}

describe('packaged sidecar shutdown', () => {
  it('rejects surviving generation processes and always closes the log handle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'openpixo-sidecar-close-'));
    const logPath = join(root, 'latest.log');
    const closeLog = vi.fn(async () => undefined);
    const observe = vi.fn(async () => undefined);
    const stop = vi.fn(async () => ({
      alreadyStopped: false,
      forcedPids: [42],
      gracefulAccepted: false,
      matchedPids: [42],
      remainingPids: [42],
      stoppedPids: [],
    }));
    const child = Object.assign(new EventEmitter(), {
      exitCode: null,
      pid: 42,
      signalCode: null,
    });

    try {
      await expect(closeManagedChild({
        app: APP_KEYS.DAEMON,
        child,
        generation: { stop },
        logHandle: { close: closeLog },
        logPath,
        stamp: testStamp(),
      } as unknown as Parameters<typeof closeManagedChild>[0], observe)).rejects.toThrow(
        'failed to stop packaged daemon sidecar processes: 42',
      );
      expect(closeLog).toHaveBeenCalledOnce();
      expect(observe).toHaveBeenCalledWith({ stage: 'cleanup_daemon', outcome: 'failed', duration_ms: expect.any(Number), forced_process_count: 1, remaining_process_count: 1 });
      expect(readFileSync(logPath, 'utf8')).toContain('shutdown requested');
      expect(readFileSync(logPath, 'utf8')).not.toContain('exited app=daemon');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('packaged child stamps', () => {
  it.each(['runtime', 'headless'] as const)(
    'propagates the owning %s mode to daemon and web children',
    (mode) => {
      const runtime = {
        app: APP_KEYS.DESKTOP,
        base: '/runtime',
        mode,
        namespace: 'test',
        source: 'openpixo-packaged',
      } as const;

      expect(packagedChildStamp(APP_KEYS.DAEMON, 'stable', runtime).mode).toBe(mode);
      expect(packagedChildStamp(APP_KEYS.WEB, 'stable', runtime).mode).toBe(mode);
    },
  );
});

describe('resolveDaemonStatusTimeoutMs', () => {
  it('uses the 35-second baseline budget on platforms without a known slow-cold-start class', () => {
    expect(resolveDaemonStatusTimeoutMs('freebsd')).toBe(35_000);
  });

  it('widens the baseline to 90 seconds on darwin for packaged 0.18.1+ Apple Silicon cold starts', () => {
    // Packaged 0.18.1 macOS launches can exceed the 35s baseline on slower
    // Apple Silicon cold boots, after which the parent tears the sidecars down
    // and the desktop falls back to a stale web URL. The wider budget matches
    // the win32/linux "slow, not dead" safety net.
    // https://github.com/example-org/plugin-fixtures/issues/6637
    expect(resolveDaemonStatusTimeoutMs('darwin')).toBe(90_000);
  });

  it('widens the baseline to 90 seconds on linux for AppImage FUSE cold starts', () => {
    // Every AppImage launch mounts a fresh FUSE squashfs with a cold VFS page
    // cache, so the daemon demand-pages its bundled node binary through FUSE on
    // EVERY launch and can blow past the 35s baseline. The prewarm pass cuts the
    // usual case to a few seconds; the wider budget is the safety net for slow
    // devices, mirroring the win32 rationale.
    // https://github.com/example-org/plugin-fixtures/issues/5835
    expect(resolveDaemonStatusTimeoutMs('linux')).toBe(90_000);
  });

  it('widens the baseline to 90 seconds on win32 for AV-scan-slow first launches', () => {
    // Windows Defender scanning freshly-written packaged binaries inflates the
    // daemon cold start (native better-sqlite3 load + first SQLite open + pipe
    // bind) past 35s; PostHog showed ~90% of the status-timeout devices did open
    // on a later launch, so the wider budget lets the first launch succeed.
    expect(resolveDaemonStatusTimeoutMs('win32')).toBe(90_000);
  });


});

describe('packaged web URL registration', () => {
  it('registers the current dynamic web URL with the daemon sidecar and supports a later port', async () => {
    const received: unknown[] = [];
    const { LaunchPeer } = await import('@openpixo/sidecar');
    const parent = LaunchPeer.create();
    const daemon = LaunchPeer.consume(parent.environment());
    const invoke = async (stamp: unknown, action: string, frame: unknown, options: unknown) =>
      daemon.receive(action, frame, input => {
        received.push([stamp, action, input, options]);
        return { accepted: true };
      });
    const daemonStamp = testStamp();
    await registerPackagedWebUrl(daemonStamp, 'http://127.0.0.1:64248', parent, invoke as never);
    await registerPackagedWebUrl(daemonStamp, 'http://127.0.0.1:53421', parent, invoke as never);
    expect(received).toEqual([
      [daemonStamp, 'register-web-url', { url: 'http://127.0.0.1:64248' }, { timeoutMs: 1200 }],
      [daemonStamp, 'register-web-url', { url: 'http://127.0.0.1:53421' }, { timeoutMs: 1200 }],
    ]);
  });
});

describe('packaged stale sidecar retirement', () => {
  const stopped = (overrides: Partial<{
    matchedPids: number[];
    remainingPids: number[];
    staleEndpointRemoved: boolean;
  }> = {}) => ({
    alreadyStopped: false,
    forcedPids: [],
    gracefulAccepted: false,
    matchedPids: overrides.matchedPids ?? [4321],
    remainingPids: overrides.remainingPids ?? [],
    staleEndpointRemoved: overrides.staleEndpointRemoved ?? false,
    stoppedPids: overrides.matchedPids ?? [4321],
  });

  async function withLog(run: (logPath: string) => Promise<void>): Promise<void> {
    const root = mkdtempSync(join(tmpdir(), 'pixo-packaged-retire-'));
    try {
      await run(join(root, 'latest.log'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it('delegates a clean first boot to the sidecar lifecycle atomic', async () => {
    await withLog(async (logPath) => {
      const stop = vi.fn(async () => ({ ...stopped({ matchedPids: [] }), alreadyStopped: true }));
      await expect(retireExistingSidecar(testStamp(), logPath, {
        stop,
      })).resolves.toBeUndefined();
      expect(stop).toHaveBeenCalledOnce();
    });
  });

  it('retires an unresponsive daemon through the sidecar lifecycle atomic', async () => {
    await withLog(async (logPath) => {
      const stop = vi.fn(async () => stopped());
      await expect(retireExistingSidecar(testStamp(), logPath, {
        stop,
      })).resolves.toBeUndefined();
      expect(stop).toHaveBeenCalledOnce();
    });
  });

  it('retires an unresponsive web generation through the same lifecycle atomic', async () => {
    await withLog(async (logPath) => {
      const stop = vi.fn(async () => stopped());
      await expect(retireExistingSidecar(testStamp(APP_KEYS.WEB), logPath, {
        stop,
      })).resolves.toBeUndefined();
      expect(stop).toHaveBeenCalledOnce();
    });
  });

  it('allows recovery when the lifecycle atomic removes only a stale endpoint', async () => {
    await withLog(async (logPath) => {
      await expect(retireExistingSidecar(testStamp(APP_KEYS.WEB), logPath, {
        stop: async () => stopped({ matchedPids: [], staleEndpointRemoved: true }),
      })).resolves.toBeUndefined();
    });
  });

  it('does not relaunch after a healthy generation fails to stop', async () => {
    await withLog(async (logPath) => {
      await expect(retireExistingSidecar(testStamp(APP_KEYS.WEB), logPath, {
        stop: async () => stopped({ remainingPids: [4321] }),
      })).rejects.toThrow('generation remains: 4321');
    });
  });

  it('retires the daemon and web in one lifecycle call, so startup pays for one process snapshot', async () => {
    await withLog(async (logPath) => {
      const stop = vi.fn(async (_requests: ReadonlyArray<{ stamp: SidecarStamp; options?: { termGraceMs?: number } }>) =>
        ({ ...stopped({ matchedPids: [] }), alreadyStopped: true, results: [] }));
      await expect(retireExistingSidecars([
        { stamp: testStamp(), logPath },
        { stamp: testStamp(APP_KEYS.WEB), logPath },
      ], { stop })).resolves.toBeUndefined();
      expect(stop).toHaveBeenCalledOnce();
      expect(stop.mock.calls[0]![0]).toEqual([
        { stamp: testStamp(), options: { termGraceMs: 2_500 } },
        { stamp: testStamp(APP_KEYS.WEB), options: { termGraceMs: 2_500 } },
      ]);
    });
  });

  it('blocks the launch and logs for each sidecar when a batched generation will not stop', async () => {
    await withLog(async (logPath) => {
      await expect(retireExistingSidecars([
        { stamp: testStamp(), logPath },
        { stamp: testStamp(APP_KEYS.WEB), logPath },
      ], { stop: async () => ({ ...stopped({ remainingPids: [4321] }), results: [] }) })).rejects.toThrow('generation remains: 4321');
      const log = readFileSync(logPath, 'utf8');
      expect(log).toContain('existing sidecar shutdown failed app=daemon');
      expect(log).toContain('existing sidecar shutdown failed app=web');
    });
  });
});

describe('reserved daemon port', () => {
  it('reserves a free loopback port for the daemon before it starts', async () => {
    const allocate = vi.fn(async () => ({ port: 51234, source: 'dynamic' as const }));
    await expect(reservePackagedDaemonPort(allocate)).resolves.toBe('51234');
    expect(allocate).toHaveBeenCalledWith({ label: 'daemon' });
  });

  it('fails the start when the daemon is not on the port the web proxies to', () => {
    expect(() => assertDaemonOnReservedPort('http://127.0.0.1:51234', '51234')).not.toThrow();
    expect(() => assertDaemonOnReservedPort('http://127.0.0.1:60000', '51234'))
      .toThrow('daemon reported http://127.0.0.1:60000, not its reserved port 51234');
  });
});

describe('packaged child Vite+ environment forwarding', () => {
  it('forwards JSON IPC tracing without forwarding unrelated variables', () => {
    const env = resolvePackagedChildBaseEnv({
      PIXO_JSON_IPC_TRACE: '1',
      RANDOM_INTERNAL_FLAG: 'drop-me',
    });

    expect(env.PIXO_JSON_IPC_TRACE).toBe('1');
    expect(env.RANDOM_INTERNAL_FLAG).toBeUndefined();
  });

  it('forwards CODEX_HOME so isolated and managed Codex installs never fall back to another user config', () => {
    const env = resolvePackagedChildBaseEnv({
      CODEX_HOME: '/tmp/isolated-codex-home',
      HOME: '/Users/tester',
      RANDOM_INTERNAL_FLAG: 'drop-me',
    });

    expect(env.CODEX_HOME).toBe('/tmp/isolated-codex-home');
    expect(env.RANDOM_INTERNAL_FLAG).toBeUndefined();
  });

  it('keeps VP_HOME in the packaged child base env without forwarding unrelated variables', () => {
    const env = resolvePackagedChildBaseEnv({
      HOME: '/Users/tester',
      LANG: 'en_US.UTF-8',
      RANDOM_INTERNAL_FLAG: 'drop-me',
      VP_HOME: '/Users/tester/.custom-vite-plus',
    });

    expect(env).toMatchObject({
      HOME: '/Users/tester',
      LANG: 'en_US.UTF-8',
      VP_HOME: '/Users/tester/.custom-vite-plus',
    });
    expect(env.RANDOM_INTERNAL_FLAG).toBeUndefined();
  });

  it('forwards standard Node proxy variables to packaged sidecars', () => {
    const env = resolvePackagedChildBaseEnv({
      ALL_PROXY: 'socks5://127.0.0.1:1080',
      HOME: '/Users/tester',
      HTTP_PROXY: 'http://127.0.0.1:7890',
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: 'localhost,127.0.0.1',
      RANDOM_INTERNAL_FLAG: 'drop-me',
      all_proxy: 'socks5://127.0.0.1:1081',
      http_proxy: 'http://127.0.0.1:7891',
      https_proxy: 'http://127.0.0.1:7891',
      no_proxy: 'localhost,127.0.0.1,::1',
    });

    expect(env).toMatchObject({
      ALL_PROXY: 'socks5://127.0.0.1:1081',
      HOME: '/Users/tester',
      HTTP_PROXY: 'http://127.0.0.1:7891',
      HTTPS_PROXY: 'http://127.0.0.1:7891',
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: 'localhost,127.0.0.1,::1',
    });
    if (process.platform !== 'win32') {
      expect(env).toMatchObject({
        all_proxy: 'socks5://127.0.0.1:1081',
        http_proxy: 'http://127.0.0.1:7891',
        https_proxy: 'http://127.0.0.1:7891',
        no_proxy: 'localhost,127.0.0.1,::1',
      });
    }
    expect(env.RANDOM_INTERNAL_FLAG).toBeUndefined();
  });

  it('merges system proxy env when the packaged app was GUI-launched without shell proxy vars', () => {
    const env = resolvePackagedChildBaseEnv(
      {
        HOME: '/Users/tester',
      },
      false,
      {
        HTTP_PROXY: 'http://system-proxy:8080',
        HTTPS_PROXY: 'http://system-proxy:8443',
        ALL_PROXY: 'socks5://system-proxy:1080',
        NO_PROXY: '.local,localhost',
        NODE_USE_ENV_PROXY: '1',
      },
    );

    expect(env).toMatchObject({
      HOME: '/Users/tester',
      HTTP_PROXY: 'http://system-proxy:8080',
      HTTPS_PROXY: 'http://system-proxy:8443',
      ALL_PROXY: 'socks5://system-proxy:1080',
      NO_PROXY: '.local,localhost',
      NODE_USE_ENV_PROXY: '1',
    });
  });

  it('lets forwarded lowercase proxy env override system uppercase proxy env', () => {
    const env = resolvePackagedChildBaseEnv(
      {
        HOME: '/Users/tester',
        https_proxy: 'http://user-lowercase:9443',
      },
      false,
      {
        HTTPS_PROXY: 'http://system-uppercase:8443',
        NODE_USE_ENV_PROXY: '1',
      },
    );

    expect(env.HTTPS_PROXY).toBe('http://user-lowercase:9443');
    if (process.platform !== 'win32') {
      expect(env.https_proxy).toBe('http://user-lowercase:9443');
    }
  });

  it('enables Node env proxy support for forwarded lowercase proxy env', () => {
    const env = resolvePackagedChildBaseEnv(
      {
        HOME: '/Users/tester',
        https_proxy: 'http://user-lowercase:9443',
      },
      false,
      {},
    );

    expect(env.HTTPS_PROXY).toBe('http://user-lowercase:9443');
    expect(env.NODE_USE_ENV_PROXY).toBe('1');
    if (process.platform !== 'win32') {
      expect(env.https_proxy).toBe('http://user-lowercase:9443');
    }
  });

  it('can skip injecting system proxy env into the packaged daemon base env', () => {
    const env = resolvePackagedChildBaseEnv(
      {
        HOME: '/Users/tester',
      },
      true,
      {
        HTTP_PROXY: 'http://system-proxy:8080',
        HTTPS_PROXY: 'http://system-proxy:8443',
        NODE_USE_ENV_PROXY: '1',
      },
      false,
    );

    expect(env).toMatchObject({
      HOME: '/Users/tester',
    });
    expect(env.HTTP_PROXY).toBeUndefined();
    expect(env.HTTPS_PROXY).toBeUndefined();
    expect(env.NODE_USE_ENV_PROXY).toBeUndefined();
  });

  it('forwards PIXO_ALLOWED_INTERNAL_HOSTS so the daemon can resolve trusted loopback hosts in packaged sidecars', () => {
    const env = resolvePackagedChildBaseEnv({
      HOME: '/Users/tester',
      PIXO_ALLOWED_INTERNAL_HOSTS: '127.0.0.1,localhost',
      RANDOM_INTERNAL_FLAG: 'drop-me',
    });

    expect(env.PIXO_ALLOWED_INTERNAL_HOSTS).toBe('127.0.0.1,localhost');
    expect(env.RANDOM_INTERNAL_FLAG).toBeUndefined();
  });

  // Unity Hub editors were not found by the installed app: `unity-locate.ts` asks for ProgramFiles
  // and APPDATA, and the daemon's environment had neither.
  const WINDOWS_USER_ENV = {
    ALLUSERSPROFILE: 'C:\\ProgramData',
    APPDATA: 'C:\\Users\\Ada\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\Ada\\AppData\\Local',
    // Git Bash and some launchers spell it in capitals; Windows treats both as one variable.
    PROGRAMFILES: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    ProgramData: 'C:\\ProgramData',
    SystemDrive: 'C:',
    SystemRoot: 'C:\\Windows',
    USERPROFILE: 'C:\\Users\\Ada',
  };

  it('tells the daemon where Windows keeps programs and user files', () => {
    expect(resolvePackagedChildBaseEnv(WINDOWS_USER_ENV, true, {}, false)).toEqual(WINDOWS_USER_ENV);
  });

  it('keeps provider keys, the Windows folders and everything else unlisted from the web process', () => {
    const parent = { ...WINDOWS_USER_ENV, FAL_KEY: 'fal', OPENAI_API_KEY: 'sk', GITHUB_TOKEN: 'ghp', AWS_SECRET_ACCESS_KEY: 'aws' };
    expect(resolvePackagedChildBaseEnv(parent, false, {})).toEqual({});
    const daemon = resolvePackagedChildBaseEnv(parent, true, {}, false);
    expect(daemon).toMatchObject({ OPENAI_API_KEY: 'sk', GITHUB_TOKEN: 'ghp' });
    expect(daemon).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
  });

  it('leaves out ComSpec and PATHEXT, which would change what the installed daemon runs', () => {
    // Terminals open ComSpec when it is set (PowerShell otherwise), and a broken inherited
    // PATHEXT hides every installed program.
    expect(resolvePackagedChildBaseEnv({ ComSpec: 'C:\\Windows\\system32\\cmd.exe', PATHEXT: '.CPL' }, true, {}, false)).toEqual({});
  });

  it('puts the bundled Node.js after everything else so a Node the user installed still wins', () => {
    const userNode = join(tmpdir(), 'user-node');
    const bundled = join(tmpdir(), 'resources', 'openpixo', 'bin', 'libexec', 'node');
    const pathEntries = resolvePackagedPathEnv([userNode, '/usr/bin'].join(delimiter), [bundled]).split(delimiter);
    expect(pathEntries[0]).toBe(userNode);
    expect(pathEntries.at(-1)).toBe(bundled);
  });

  it('finds the bundled Node.js only when the build shipped its executable', async () => {
    const resourceRoot = mkdtempSync(join(tmpdir(), 'pixo-packaged-bundled-node-'));
    try {
      await expect(resolvePackagedBundledNodeDir(resourceRoot)).resolves.toBeNull();
      const dir = join(resourceRoot, 'bin', 'libexec', 'node');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, process.platform === 'win32' ? 'node.exe' : 'node'), '');
      await expect(resolvePackagedBundledNodeDir(resourceRoot)).resolves.toBe(dir);
    } finally {
      rmSync(resourceRoot, { recursive: true, force: true });
    }
  });

  it('runs sidecar supervisors on the bundled Node.js, or on Electron when the build has none', async () => {
    const resourceRoot = mkdtempSync(join(tmpdir(), 'pixo-packaged-supervisor-node-'));
    try {
      await expect(resolvePackagedSupervisorCommand(resourceRoot)).resolves.toBeNull();
      const dir = join(resourceRoot, 'bin', 'libexec', 'node');
      const executable = join(dir, process.platform === 'win32' ? 'node.exe' : 'node');
      mkdirSync(dir, { recursive: true });
      writeFileSync(executable, '');
      await expect(resolvePackagedSupervisorCommand(resourceRoot)).resolves.toBe(executable);
    } finally {
      rmSync(resourceRoot, { recursive: true, force: true });
    }
  });

  it('adds custom VP_HOME/bin to the packaged PATH builder', () => {
    const vpHome = mkdtempSync(join(tmpdir(), 'pixo-packaged-vp-home-'));
    const originalVpHome = process.env.VP_HOME;
    try {
      process.env.VP_HOME = vpHome;
      const pathEntries = resolvePackagedPathEnv('/usr/bin').split(delimiter);

      expect(pathEntries).toContain('/usr/bin');
      expect(pathEntries).toContain(join(vpHome, 'bin'));
    } finally {
      if (originalVpHome == null) delete process.env.VP_HOME;
      else process.env.VP_HOME = originalVpHome;
      rmSync(vpHome, { recursive: true, force: true });
    }
  });
});

describe('resolvePackagedElectronNodeCommand', () => {
  it('uses the hidden Electron helper as the macOS Electron-as-Node command when available', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pixo-packaged-electron-helper-'));
    try {
      const appPath = posix.join(root.replaceAll('\\', '/'), 'OpenPixo.app');
      const execPath = posix.join(appPath, 'Contents', 'MacOS', 'OpenPixo');
      const helperPath = posix.join(
        appPath,
        'Contents',
        'Frameworks',
        'OpenPixo Helper.app',
        'Contents',
        'MacOS',
        'OpenPixo Helper',
      );

      mkdirSync(posix.join(appPath, 'Contents', 'MacOS'), { recursive: true });
      mkdirSync(dirname(helperPath), { recursive: true });
      writeFileSync(execPath, '#!/bin/sh\n', 'utf8');
      writeFileSync(helperPath, '#!/bin/sh\n', 'utf8');

      await expect(resolvePackagedElectronNodeCommand(execPath, 'darwin')).resolves.toSatisfy(
        (value: string) => slashPath(value) === helperPath,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('falls back to the main executable when the macOS helper is unavailable', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pixo-packaged-no-electron-helper-'));
    try {
      const execPath = join(root, 'OpenPixo.app', 'Contents', 'MacOS', 'OpenPixo');
      mkdirSync(dirname(execPath), { recursive: true });
      writeFileSync(execPath, '#!/bin/sh\n', 'utf8');

      await expect(resolvePackagedElectronNodeCommand(execPath, 'darwin')).resolves.toBe(execPath);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps the main executable on non-macOS platforms', async () => {
    const execPath = '/opt/OpenPixo/openpixo';

    await expect(resolvePackagedElectronNodeCommand(execPath, 'linux')).resolves.toBe(execPath);
  });
});

/**
 * Build a child-process stand-in that satisfies the `watch.child`
 * shape `waitForStatus` consumes. We only use `once('exit')`,
 * `off('exit')`, and the synchronous `exitCode` / `signalCode`
 * fields, so an EventEmitter plus those two properties is enough.
 */
function fakeChild(): EventEmitter & {
  exitCode: number | null;
  pid: number;
  signalCode: NodeJS.Signals | null;
  fireExit: (code: number | null, signal: NodeJS.Signals | null) => void;
} {
  const emitter = new EventEmitter() as EventEmitter & {
    exitCode: number | null;
    pid: number;
    signalCode: NodeJS.Signals | null;
    fireExit: (code: number | null, signal: NodeJS.Signals | null) => void;
  };
  emitter.exitCode = null;
  emitter.pid = 1234;
  emitter.signalCode = null;
  emitter.fireExit = (code, signal) => {
    emitter.exitCode = code;
    emitter.signalCode = signal;
    emitter.emit('exit', code, signal);
  };
  return emitter;
}

describe('buildPackagedDaemonEnv', () => {
  // PR #974 round-5 (lefarcen P2): the daemon's import-folder gate must
  // be ON when an Electron desktop is being started alongside the daemon
  // and OFF in headless packaged mode (daemon+web only, no shell.openPath
  // surface, no client to register a secret). Pin both branches against
  // a real pure-helper invocation so a future refactor can't silently
  // regress either side.
  function fakePaths(): PackagedNamespacePaths {
    return {
      cacheRoot: '/tmp/pixo-pkg/cache',
      dataRoot: '/tmp/pixo-pkg/data',
      desktopLogPath: '/tmp/pixo-pkg/logs/desktop/latest.log',
      desktopLogsRoot: '/tmp/pixo-pkg/logs/desktop',
      electronSessionDataRoot: '/tmp/pixo-pkg/user-data/session',
      electronUserDataRoot: '/tmp/pixo-pkg/user-data',
      installationRoot: '/tmp/pixo-pkg/..',
      installerObservationRoot: '/tmp/pixo-pkg/data/observations/installer',
      logsRoot: '/tmp/pixo-pkg/logs',
      namespaceRoot: '/tmp/pixo-pkg',
      resourceRoot: '/tmp/pixo-pkg/resources',
      runtimeRoot: '/tmp/pixo-pkg/runtime',
      updateRoot: '/tmp/pixo-pkg/updates',
    };
  }

  function fakeConfig(overrides: Partial<PackagedDaemonEnvOptions['config']> = {}): PackagedDaemonEnvOptions['config'] {
    return { appVersion: null, daemonCliEntry: null, nodeCommand: null, services: {}, ...overrides };
  }

it('passes the original desktop attempt/session to the daemon before it starts', async () => {
  const env = await buildPackagedDaemonEnv(fakePaths(), {
    config: fakeConfig({ appVersion: '1.0.0-beta.1' }), requireDesktopAuth: true,
    launchContext: { app_session_id: 'session-1', launch_attempt_id: 'attempt-1' },
  });
  expect(env).toMatchObject({ PIXO_APP_SESSION_ID: 'session-1', PIXO_LAUNCH_ATTEMPT_ID: 'attempt-1', PIXO_APP_VERSION: '1.0.0-beta.1' });
});

  it('uses the namespace runtime root for child processes without reading cwd', () => {
    const cwd = vi.spyOn(process, 'cwd').mockImplementation(() => {
      throw new Error('uv_cwd');
    });

    try {
      expect(createPackagedSidecarSpawnOptions({
        env: { NODE_ENV: 'production' },
        logFd: 42,
        paths: fakePaths(),
      })).toEqual({
        cwd: '/tmp/pixo-pkg/runtime',
        env: { NODE_ENV: 'production' },
        stdio: ['ignore', 42, 42],
        windowsHide: true,
      });
      expect(cwd).not.toHaveBeenCalled();
    } finally {
      cwd.mockRestore();
    }
  });

  it('sets PIXO_REQUIRE_DESKTOP_AUTH=1 when requireDesktopAuth=true (Electron entry)', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig({ appVersion: '1.2.3' }),
      requireDesktopAuth: true,
    });
    expect(env.PIXO_REQUIRE_DESKTOP_AUTH).toBe('1');
    expect(env.PIXO_DATA_DIR).toBe('/tmp/pixo-pkg/data');
    expect(env.PIXO_RESOURCE_ROOT).toBe('/tmp/pixo-pkg/resources');
    expect(env.PIXO_APP_VERSION).toBe('1.2.3');
  });

  it('hands the baked OpenPixo Cloud to the daemon, and nothing when none is baked', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig({ services: { cloudUrl: 'https://prod.example.com', cloudAnonKey: 'anon-production', cloudAgentUrl: 'https://api.example.com' } }),
      requireDesktopAuth: true,
    });
    expect(env).toMatchObject({ PIXO_CLOUD_URL: 'https://prod.example.com', PIXO_CLOUD_ANON_KEY: 'anon-production', PIXO_AGENT_URL: 'https://api.example.com' });
    const local = await buildPackagedDaemonEnv(fakePaths(), { config: fakeConfig(), requireDesktopAuth: true });
    expect(local.PIXO_CLOUD_URL).toBeUndefined();
    expect(local.PIXO_CLOUD_ANON_KEY).toBeUndefined();
  });

  it('forwards updater controls needed by a historical desktop handoff', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig({ appVersion: '1.2.3' }),
      parentEnv: {
        PIXO_UPDATE_CURRENT_VERSION: '1.2.3',
        PIXO_UPDATE_INSTALLED_VERSION: '1.0.0',
        PIXO_UPDATE_METADATA_URL: 'http://127.0.0.1:54321/stable/latest/metadata.json',
        PIXO_UPDATE_UNLISTED: 'must-not-leak-through-handoff-env',
      },
      requireDesktopAuth: true,
    });

    expect(env.PIXO_UPDATE_CURRENT_VERSION).toBe('1.2.3');
    expect(env.PIXO_UPDATE_INSTALLED_VERSION).toBe('1.0.0');
    expect(env.PIXO_UPDATE_METADATA_URL).toBe('http://127.0.0.1:54321/stable/latest/metadata.json');
    expect(env.PIXO_UPDATE_UNLISTED).toBeUndefined();
  });

  it('omits PIXO_REQUIRE_DESKTOP_AUTH entirely when requireDesktopAuth=false (headless)', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig(),
      requireDesktopAuth: false,
    });
    // Round-5 (lefarcen P2): MUST NOT set the env var, even to "0" —
    // the daemon's gate trigger is `process.env.PIXO_REQUIRE_DESKTOP_AUTH === '1'`,
    // so a literal "0" would behave the same as omitted today, but a
    // future code change to truthy-check the variable would silently
    // re-arm the gate. Omitted is the intent.
    expect('PIXO_REQUIRE_DESKTOP_AUTH' in env).toBe(false);
    expect(env.PIXO_DATA_DIR).toBe('/tmp/pixo-pkg/data');
    expect(env.PIXO_APP_VERSION).toBeUndefined();
  });

  it('forwards the signed packaged launcher used to bootstrap MCP headlessly', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig({
        appVersion: '1.2.3',
        daemonCliEntry: '/Applications/OpenPixo.app/Contents/Resources/app/prebundled/daemon/daemon-cli.mjs',
      }),
      mcpBootstrapArgs: [
        '-g',
        '-j',
        '/Applications/OpenPixo.app',
        '--args',
        '--headless',
      ],
      mcpBootstrapCommand:
        '/usr/bin/open',
      requireDesktopAuth: false,
    });

    expect(env.PIXO_MCP_BOOTSTRAP_COMMAND).toBe(
      '/usr/bin/open',
    );
    expect(JSON.parse(env.PIXO_MCP_BOOTSTRAP_ARGS ?? 'null')).toEqual([
      '-g',
      '-j',
      '/Applications/OpenPixo.app',
      '--args',
      '--headless',
    ]);
  });

  it('forwards daemonCliEntry through PIXO_DAEMON_CLI_PATH when set', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig({ daemonCliEntry: '/path/to/cli/dist/index.js' }),
      requireDesktopAuth: true,
    });
    expect(env.PIXO_DAEMON_CLI_PATH).toBe('/path/to/cli/dist/index.js');
  });

  it('forwards the packaged node command as PIXO_NODE_BIN for agent wrapper calls', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig({ nodeCommand: 'C:\\Users\\Ada\\AppData\\Local\\Programs\\OpenPixo\\resources\\openpixo\\bin\\node.exe' }),
      requireDesktopAuth: true,
    });

    expect(env.PIXO_NODE_BIN).toBe(
      'C:\\Users\\Ada\\AppData\\Local\\Programs\\OpenPixo\\resources\\openpixo\\bin\\node.exe',
    );
  });

  it('lets an update feed named by the launching environment replace the baked one', async () => {
    const config = fakeConfig({ services: { updateMetadataUrl: 'https://updates.example.test/metadata.json' } });
    expect((await buildPackagedDaemonEnv(fakePaths(), { config, requireDesktopAuth: true, parentEnv: {} })).PIXO_UPDATE_METADATA_URL)
      .toBe('https://updates.example.test/metadata.json');
    expect((await buildPackagedDaemonEnv(fakePaths(), {
      config, requireDesktopAuth: true, parentEnv: { PIXO_UPDATE_METADATA_URL: 'http://127.0.0.1:54321/metadata.json' },
    })).PIXO_UPDATE_METADATA_URL).toBe('http://127.0.0.1:54321/metadata.json');
  });

  it('forwards the usage-events ingest address to the daemon spawn env when baked into the bundle', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig({ services: { usageEventsUrl: 'https://events.test.invalid' } }),
      requireDesktopAuth: true,
    });
    expect(env.PIXO_USAGE_EVENTS_URL).toBe('https://events.test.invalid');
    expect(env.POSTHOG_KEY).toBeUndefined();
  });

  it('omits the ingest address for builds that have none', async () => {
    const env = await buildPackagedDaemonEnv(fakePaths(), {
      config: fakeConfig(),
      requireDesktopAuth: true,
    });
    expect(env.PIXO_USAGE_EVENTS_URL).toBeUndefined();
  });
});

describe('waitForStatus child-exit fast-fail', () => {
  // Startup failures must surface promptly with the daemon log path.

  it('rejects within milliseconds when the child exits before status is ready', async () => {
    const child = fakeChild();
    const ipcPath = '/tmp/pixo-test-no-such-ipc-' + Date.now();
    const logPath = '/tmp/pixo-test-daemon.log';

    const startedAt = Date.now();
    const promise = waitForStatus<{ url: string | null }>(
      { label: 'daemon', read: async () => { throw new Error(`missing ${ipcPath}`); } },
      (status) => status.url != null,
      90_000,
      { child, logPath },
    );

    // A startup failure must reject before the status deadline.
    setTimeout(() => child.fireExit(1, null), 50);

    let captured: unknown;
    try {
      await promise;
    } catch (err) {
      captured = err;
    }
    const elapsed = Date.now() - startedAt;

    expect(captured).toBeInstanceOf(Error);
    expect((captured as Error).message).toMatch(/daemon exited before reporting status/);
    expect((captured as Error).message).toContain('code=1');
    expect((captured as Error).message).toContain(logPath);

    // Do not wait for the full platform status budget.
    // Allow generous slack for slow CI runners; the fix should bound this
    // to roughly the IPC poll cadence (150ms) plus a couple of timer ticks.
    expect(elapsed).toBeLessThan(2_000);
  });

  it('detects a child that exited synchronously before waitForStatus was entered', async () => {
    const child = fakeChild();
    // Pretend the daemon process already exited before we got here. The
    // 'exit' event has already fired and would not re-fire for a late
    // listener, so waitForStatus must read the synchronous exitCode /
    // signalCode fields to see the bad state.
    child.exitCode = 2;
    child.signalCode = null;

    const startedAt = Date.now();
    let captured: unknown;
    try {
      await waitForStatus<{ url: string | null }>(
        { label: 'daemon', read: async () => { throw new Error('missing'); } },
        (status) => status.url != null,
        90_000,
        { child, logPath: '/tmp/pixo-test-daemon.log' },
      );
    } catch (err) {
      captured = err;
    }
    const elapsed = Date.now() - startedAt;

    expect(captured).toBeInstanceOf(Error);
    expect((captured as Error).message).toMatch(/daemon exited before reporting status/);
    expect((captured as Error).message).toContain('code=2');
    expect(elapsed).toBeLessThan(2_000);
  });

  it('does not interpret a business status pid as the generation root pid', async () => {
    const child = fakeChild();
    child.pid = 5678;
    await expect(waitForStatus<{ pid: number; url: string | null }>(
      {
        label: 'web',
        read: async () => ({ pid: 1234, url: 'http://127.0.0.1:1234' }),
      },
      (status) => status.url != null,
      250,
      { child, logPath: join(tmpdir(), 'pixo-test-web.log') },
    )).resolves.toEqual({ pid: 1234, url: 'http://127.0.0.1:1234' });
  });
});

/**
 * The web sidecar used to be spawned once and never watched. When it
 * died mid-session — observed 2026-07-25 after a 0.15.1 -> 0.16.1
 * launcher handoff reaped it — nothing respawned it, and the openpixo://
 * proxy kept forwarding to the dead port until the app was relaunched.
 *
 * The supervisor respawns it, but a sidecar that crashes during boot
 * must not respawn forever: each attempt spends a full Next.js boot.
 */
describe('createRestartPolicy', () => {
  it('allows up to maxRestarts inside the window and refuses the next one', () => {
    const policy = createRestartPolicy({ maxRestarts: 3, windowMs: 60_000 });
    expect(policy.allow(1_000)).toBe(true);
    expect(policy.allow(2_000)).toBe(true);
    expect(policy.allow(3_000)).toBe(true);
    expect(policy.allow(4_000)).toBe(false);
  });

  it('forgets attempts that fell out of the window', () => {
    const policy = createRestartPolicy({ maxRestarts: 2, windowMs: 10_000 });
    expect(policy.allow(1_000)).toBe(true);
    expect(policy.allow(2_000)).toBe(true);
    expect(policy.allow(3_000)).toBe(false);
    // 12_001 is more than windowMs after both recorded attempts, so the
    // window is empty again and a fresh burst is allowed.
    expect(policy.allow(12_001)).toBe(true);
  });

  it('defaults to 5 restarts per 60s window', () => {
    const policy = createRestartPolicy();
    for (let i = 0; i < 5; i += 1) {
      expect(policy.allow(1_000 + i)).toBe(true);
    }
    expect(policy.allow(1_006)).toBe(false);
  });
});

describe('createWebSidecarSupervisor', () => {
  type SupervisorChild = {
    exit(): void;
    exited: boolean;
    exitListeners: Array<() => void>;
    name: string;
  };

  const child = (name: string): SupervisorChild => {
    const value: SupervisorChild = {
      exit() {
        value.exited = true;
        for (const listener of value.exitListeners.splice(0)) listener();
      },
      exited: false,
      exitListeners: [],
      name,
    };
    return value;
  };

  it('keeps retrying when a replacement exits before readiness', async () => {
    const initial = child('initial');
    const failedReplacement = child('failed-replacement');
    const recovered = child('recovered');
    const spawnQueue = [initial, failedReplacement, recovered];
    const closed: string[] = [];
    const registered: string[] = [];

    const supervisor = createWebSidecarSupervisor<SupervisorChild, { url: string | null }>({
      closeChild: async (value) => {
        closed.push(value.name);
      },
      hasExited: (value) => value.exited,
      onExit: (value, listener) => value.exitListeners.push(listener),
      policy: createRestartPolicy({ maxRestarts: 5, windowMs: 60_000 }),
      registerUrl: async (url) => {
        registered.push(url);
      },
      spawn: async () => {
        const value = spawnQueue.shift();
        if (value == null) throw new Error('unexpected extra spawn');
        return value;
      },
      waitUntilReady: async (value) => {
        if (value === failedReplacement) {
          value.exit();
          throw new Error('replacement exited during boot');
        }
        return {
          url: value === initial
            ? 'http://127.0.0.1:61001'
            : 'http://127.0.0.1:61003',
        };
      },
    });

    await expect(supervisor.start()).resolves.toEqual({ url: 'http://127.0.0.1:61001' });
    initial.exit();

    await vi.waitFor(() => {
      expect(supervisor.currentUrl()).toBe('http://127.0.0.1:61003');
    });
    expect(registered).toEqual([
      'http://127.0.0.1:61001',
      'http://127.0.0.1:61003',
    ]);
    expect(closed).toEqual(['initial', 'failed-replacement']);
    expect(spawnQueue).toHaveLength(0);

    await supervisor.close();
    expect(closed).toEqual(['initial', 'failed-replacement', 'recovered']);
  });

  it('stops retrying when boot failures exhaust the restart budget', async () => {
    const initial = child('initial');
    const failedOne = child('failed-one');
    const failedTwo = child('failed-two');
    const spawnQueue = [initial, failedOne, failedTwo];
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const supervisor = createWebSidecarSupervisor<SupervisorChild, { url: string | null }>({
      closeChild: async () => undefined,
      hasExited: (value) => value.exited,
      onExit: (value, listener) => value.exitListeners.push(listener),
      policy: createRestartPolicy({ maxRestarts: 2, windowMs: 60_000 }),
      registerUrl: async () => undefined,
      spawn: async () => {
        const value = spawnQueue.shift();
        if (value == null) throw new Error('unexpected extra spawn');
        return value;
      },
      waitUntilReady: async (value) => {
        if (value !== initial) {
          value.exit();
          throw new Error('replacement exited during boot');
        }
        return { url: 'http://127.0.0.1:61501' };
      },
    });

    try {
      await supervisor.start();
      initial.exit();

      await vi.waitFor(() => {
        expect(errorLog).toHaveBeenCalledWith(
          'packaged web sidecar restart budget exhausted; not respawning',
        );
      });
      expect(spawnQueue).toHaveLength(0);
      expect(supervisor.currentUrl()).toBe('http://127.0.0.1:61501');
    } finally {
      await supervisor.close();
      errorLog.mockRestore();
    }
  });

  it('closes a replacement whose deferred spawn resolves after shutdown starts', async () => {
    const initial = child('initial');
    const lateReplacement = child('late-replacement');
    let resolveLateSpawn!: (value: SupervisorChild) => void;
    const lateSpawn = new Promise<SupervisorChild>((resolve) => {
      resolveLateSpawn = resolve;
    });
    const closed: string[] = [];
    const registered: string[] = [];
    let spawnCount = 0;

    const supervisor = createWebSidecarSupervisor<SupervisorChild, { url: string | null }>({
      closeChild: async (value) => {
        closed.push(value.name);
      },
      hasExited: (value) => value.exited,
      onExit: (value, listener) => value.exitListeners.push(listener),
      registerUrl: async (url) => {
        registered.push(url);
      },
      spawn: async () => {
        spawnCount += 1;
        return spawnCount === 1 ? initial : await lateSpawn;
      },
      waitUntilReady: async (value) => ({
        url: value === initial
          ? 'http://127.0.0.1:62001'
          : 'http://127.0.0.1:62002',
      }),
    });

    await supervisor.start();
    initial.exit();
    await vi.waitFor(() => expect(spawnCount).toBe(2));

    const closePromise = supervisor.close();
    resolveLateSpawn(lateReplacement);
    await closePromise;

    expect(registered).toEqual(['http://127.0.0.1:62001']);
    expect(closed).toEqual(['initial', 'late-replacement']);
    expect(lateReplacement.exitListeners).toHaveLength(1);
    expect(supervisor.currentUrl()).toBe('http://127.0.0.1:62001');
  });
});

/**
 * Every packaged launch opens each sidecar's latest.log with mode "w",
 * which used to DESTROY the prior session's log. That is exactly the log
 * that matters after an incident-triggered relaunch: the support bundle
 * contained only the ~70 lines written since the restart while the
 * incident-time daemon log was gone. openLog must rotate the prior file
 * aside as previous.log (exactly one prior session, no unbounded growth)
 * before truncating.
 */
describe('packaged sidecar log rotation', () => {
  it('rotates the prior latest.log aside as previous.log before truncating', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pixo-log-rotate-'));
    const logDir = join(root, 'logs', 'daemon');
    const logPath = join(logDir, 'latest.log');
    const previousPath = join(logDir, 'previous.log');
    try {
      // Session 1: nothing to rotate, log dir gets created.
      const first = await openLog(logPath);
      await first.write('session-1 incident line\n');
      await first.close();

      // Session 2 (the relaunch after the incident): session 1's content must
      // survive as previous.log while latest.log starts fresh.
      const second = await openLog(logPath);
      expect(readFileSync(previousPath, 'utf8')).toContain('session-1 incident line');
      expect(readFileSync(logPath, 'utf8')).toBe('');
      await second.write('session-2 line\n');
      await second.close();

      // Session 3: previous.log holds exactly the MOST RECENT prior session,
      // not an accumulation of every session ever.
      const third = await openLog(logPath);
      await third.close();
      const previousContent = readFileSync(previousPath, 'utf8');
      expect(previousContent).toContain('session-2 line');
      expect(previousContent).not.toContain('session-1 incident line');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  /**
   * Rotation is best-effort, but "best-effort" must never degrade INTO the data
   * loss it exists to prevent. If the rename fails for anything other than the
   * first-launch ENOENT — a Windows share-lock on previous.log, a read-only or
   * exotic filesystem — truncating latest.log destroys the only copy of the
   * incident-time log while previous.log stays unavailable to diagnostics.
   *
   * The rejection is injected with a real filesystem condition rather than a
   * module mock: renaming a file onto an existing DIRECTORY fails (EISDIR on
   * POSIX, EPERM/EACCES on Windows), which is a non-ENOENT failure on every
   * platform this ships to.
   */
  it('keeps the prior log instead of truncating it when rotation fails', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pixo-log-rotate-fail-'));
    const logDir = join(root, 'logs', 'daemon');
    const logPath = join(logDir, 'latest.log');
    try {
      mkdirSync(logDir, { recursive: true });
      writeFileSync(logPath, 'incident line that must survive\n');
      // previous.log is a directory, so rename(latest.log -> previous.log) fails
      // with a non-ENOENT error.
      mkdirSync(join(logDir, 'previous.log'), { recursive: true });

      const handle = await openLog(logPath);
      // The prior session survives in place; rotation failing is not a licence
      // to erase it.
      expect(readFileSync(logPath, 'utf8')).toContain('incident line that must survive');
      // ...and the returned handle still works, appending after the kept bytes.
      await handle.write('post-rotation-failure line\n');
      await handle.close();

      const merged = readFileSync(logPath, 'utf8');
      expect(merged).toContain('incident line that must survive');
      expect(merged).toContain('post-rotation-failure line');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});


describe('ready daemon exit supervision', () => {
  it.each([[null, 'SIGKILL', 'killed'], [null, 'SIGTERM', 'killed'], [7, null, 'crash'], [0, null, 'clean-exit']] as const)('observes runtime code=%s signal=%s once', async (code, signal, reason) => {
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
    const report = vi.fn(async () => {});
    const observer = observeDaemonExit(child, report);
    expect(observer.markReady()).toBe(true);
    child.emit('exit', code, signal);
    child.emit('exit', code, signal);
    await observer.flush();
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ exit_code: code, signal, reason, intentional: false,
      occurred_at: expect.any(String) }));
  });
  it('classifies a supervisor exit of 128 + SIGKILL as killed (OPEND-4221)', async () => {
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
    const report = vi.fn(async () => {});
    const observer = observeDaemonExit(child, report);
    observer.markReady();
    child.emit('exit', 137, null);
    await observer.flush();
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ exit_code: 137, signal: 'SIGKILL',
      reason: 'killed', intentional: false }));
  });
  it('marks intentional teardown before the signal arrives', async () => {
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
    const report = vi.fn(async () => {});
    const observer = observeDaemonExit(child, report);
    observer.markReady(); observer.beginShutdown(); child.emit('exit', null, 'SIGKILL');
    await observer.flush();
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ intentional: true, reason: 'clean-exit' }));
  });
  it('leaves startup deaths to startup reporting and refuses stale ready status', async () => {
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
    const report = vi.fn(async () => {});
    const observer = observeDaemonExit(child, report);
    child.emit('exit', null, 'SIGKILL');
    expect(observer.markReady()).toBe(false);
    await observer.flush(); expect(report).not.toHaveBeenCalled();
  });
});


it.skipIf(process.platform === 'win32')('observes a real running child killed with SIGKILL exactly once', async () => {
  const child = spawn(process.execPath, ['-e', "process.stdout.write('ready'); setInterval(() => {}, 1000)"]);
  const report = vi.fn(async () => {});
  const observer = observeDaemonExit(child, report);
  try {
    await once(child.stdout!, 'data');
    observer.markReady();
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited; await observer.flush();
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'killed', signal: 'SIGKILL', exit_code: null }));
  } finally { child.kill('SIGKILL'); }
});


it('marks forced shutdown and closes without waiting for an unresolved observation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pixo-intentional-close-'));
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
  const report = vi.fn(() => new Promise<void>(() => {}));
  const observer = observeDaemonExit(child, report); observer.markReady();
  try {
    await closeManagedChild({ app: APP_KEYS.DAEMON, child, daemonExitObserver: observer,
      logHandle: { close: async () => {} }, logPath: join(root, 'latest.log'), stamp: testStamp(),
      generation: { stop: async () => {
        child.emit('exit', null, 'SIGKILL');
        return { forcedPids: [42], remainingPids: [] };
      } },
    } as unknown as Parameters<typeof closeManagedChild>[0]);
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'clean-exit', intentional: true }));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

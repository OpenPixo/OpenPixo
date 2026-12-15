import { mkdtemp, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameWebCaptureRequest, GameWebCaptureResult } from '@openpixo/contracts';

import {
  APP_KEYS,
  SIDECAR_MESSAGES,
  SIDECAR_MODES,
  SIDECAR_SOURCES,
  type DesktopRenderFramesInput,
  type DesktopRenderFramesResult,
} from '@openpixo/sidecar-proto';

const stopRuntime = vi.fn(async () => undefined);
const startDaemonRuntime = vi.fn(async (_options?: unknown) => ({
  stop: stopRuntime,
  url: 'http://127.0.0.1:48123',
}));

vi.mock('../src/daemon-startup.js', () => ({
  startDaemonRuntime,
}));

describe('daemon sidecar startup', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    delete process.env.PIXO_WEB_PORT;
    const { resetDesktopAuthForTests } = await import('../src/desktop-auth.js');
    resetDesktopAuthForTests();
  });

  afterEach(async () => {
    const { resetDesktopAuthForTests } = await import('../src/desktop-auth.js');
    resetDesktopAuthForTests();
    delete process.env.PIXO_WEB_PORT;
  });

  it('refuses arbitrary folder minting and registration changes, and never resets spent proofs on retry', async () => {
    const { startDaemonSidecar } = await import('../src/sidecar/server.js');
    const { consumedImportNonces, getDesktopAuthSecret, signDesktopImportToken } = await import('../src/desktop-auth.js');
    const handle = await startDaemonSidecar({ base: tmpdir(), namespace: 'auth' });
    const secret = randomBytes(32);
    const register = (value: Buffer) => handle.invoke(SIDECAR_MESSAGES.REGISTER_DESKTOP_AUTH, { secret: value.toString('base64') });
    try {
      await register(secret);
      consumedImportNonces.set('spent', Date.now() + 50_000);
      await register(secret);
      expect(consumedImportNonces.has('spent')).toBe(true);
      await expect(register(randomBytes(32))).rejects.toThrow();
      expect(getDesktopAuthSecret()).toEqual(secret);
      await expect(handle.invoke("mint-import-token", { baseDir: tmpdir() })).rejects.toThrow();
      expect(() => signDesktopImportToken(secret, 'invalid\nfolder', {
        nonce: 'nonce', exp: new Date(Date.now() + 50_000).toISOString(),
      })).toThrow();
    } finally {
      await handle.stop();
    }
  });

  it('starts through the shared daemon startup path and reports live auth state', async () => {
    const { setDesktopAuthSecret } = await import('../src/desktop-auth.js');
    const { startDaemonSidecar } = await import('../src/sidecar/server.js');
    const root = await mkdtemp(join(tmpdir(), 'pixo-daemon-sidecar-'));
    const handle = await startDaemonSidecar({
      app: APP_KEYS.DAEMON,
      base: root,
      ipc: join(root, 'daemon.sock'),
      mode: SIDECAR_MODES.DEV,
      namespace: 'test',
      source: SIDECAR_SOURCES.TOOLS_DEV,
    });

    try {
      expect(startDaemonRuntime).toHaveBeenCalledWith(
        expect.objectContaining({ port: 0 }),
      );
      const initial = await handle.status();
      expect(initial.state).toBe('running');
      expect(initial.url).toBe('http://127.0.0.1:48123');
      expect(initial.desktopAuthGateActive).toBe(false);

      setDesktopAuthSecret(randomBytes(32));
      const afterAuth = await handle.status();
      expect(afterAuth.desktopAuthGateActive).toBe(true);
    } finally {
      await handle.stop();
      await handle.waitUntilStopped();
      await rm(root, { recursive: true, force: true });
    }

    expect(stopRuntime).toHaveBeenCalled();
  });

  it('passes the supervised child environment through the sidecar integration seam', async () => {
    const { startDaemonSidecar } = await import('../src/sidecar/server.js');
    const inheritedEnvironment = vi.fn(() => ({ PIXO_OPAQUE_CLIENT_CAPABILITY: 'capability' }));
    const handle = await startDaemonSidecar({
      app: APP_KEYS.DAEMON,
      base: tmpdir(),
      ipc: join(tmpdir(), 'daemon-environment.sock'),
      mode: SIDECAR_MODES.DEV,
      namespace: 'environment',
      source: SIDECAR_SOURCES.TOOLS_DEV,
    }, { inheritedEnvironment });

    try {
      expect(startDaemonRuntime).toHaveBeenCalledWith(expect.objectContaining({ inheritedEnvironment }));
    } finally {
      await handle.stop();
    }
  });

  it('registers the live packaged web URL after daemon startup and replaces it on restart', async () => {
    const { startDaemonSidecar } = await import('../src/sidecar/server.js');
    const root = await mkdtemp(join(tmpdir(), 'pixo-daemon-sidecar-web-url-'));
    const handle = await startDaemonSidecar({
      app: APP_KEYS.DAEMON,
      base: root,
      ipc: join(root, 'daemon.sock'),
      mode: SIDECAR_MODES.RUNTIME,
      namespace: 'packaged-web-url',
      source: SIDECAR_SOURCES.PACKAGED,
    });

    try {
      expect((await handle.status()).trustedWebOriginPort).toBeNull();

      await handle.invoke(SIDECAR_MESSAGES.REGISTER_WEB_URL, { url: 'http://127.0.0.1:64248' });
      expect(process.env.PIXO_WEB_PORT).toBe('64248');
      expect((await handle.status()).trustedWebOriginPort).toBe(64248);

      await handle.invoke(SIDECAR_MESSAGES.REGISTER_WEB_URL, { url: 'http://127.0.0.1:53421' });
      expect(process.env.PIXO_WEB_PORT).toBe('53421');
      expect((await handle.status()).trustedWebOriginPort).toBe(53421);
    } finally {
      await handle.stop();
      await handle.waitUntilStopped();
      await rm(root, { recursive: true, force: true });
    }
  });
  it('does not invoke frame rendering on an older desktop without the advertised capability', async () => {
    const { startDaemonSidecar } = await import('../src/sidecar/server.js');
    const root = await mkdtemp(join(tmpdir(), 'pixo-daemon-sidecar-frame-gate-'));
    const invokeDesktop = vi.fn();
    const statusDesktop = vi.fn(async () => ({
      pid: process.pid,
      state: 'running' as const,
      updatedAt: new Date().toISOString(),
      url: null,
      windowVisible: false,
    }));
    const handle = await startDaemonSidecar({
      app: APP_KEYS.DAEMON,
      base: root,
      ipc: join(root, 'daemon.sock'),
      mode: SIDECAR_MODES.RUNTIME,
      namespace: `frame-gate-${randomBytes(4).toString('hex')}`,
      source: SIDECAR_SOURCES.PACKAGED,
    }, { invokeDesktop, statusDesktop });

    try {
      const runtimeOptions = startDaemonRuntime.mock.lastCall?.[0] as {
        desktopFrameRenderer?: (
          input: DesktopRenderFramesInput,
        ) => Promise<DesktopRenderFramesResult>;
      };
      const result = await runtimeOptions.desktopFrameRenderer?.({
        height: 180,
        html: '<main></main>',
        outputDir: join(root, 'frames'),
        width: 320,
      });
      expect(result).toMatchObject({
        errorCode: 'FRAME_RENDERER_NOT_READY',
        ok: false,
      });
      expect(statusDesktop).toHaveBeenCalledWith(5_000);
      expect(invokeDesktop).not.toHaveBeenCalled();
    } finally {
      await handle.stop();
      await handle.waitUntilStopped();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('defers lifecycle stop while a handoff journal hold is active', async () => {
    const {
      holdParentMonitorExit,
      waitForParentMonitorRelease,
    } = await import('../src/sidecar/parent-monitor-gate.js');
    const release = holdParentMonitorExit();
    const stop = vi.fn(async () => undefined);
    const lifecycleStop = waitForParentMonitorRelease().then(stop);

    try {
      await Promise.resolve();
      expect(stop).not.toHaveBeenCalled();
      release();
      await lifecycleStop;
      expect(stop).toHaveBeenCalledOnce();
    } finally {
      release();
    }
  });

  it('keeps a stable actionable screenshot reason when the desktop host is absent', async () => {
    const { startDaemonSidecar } = await import('../src/sidecar/server.js');
    const root = await mkdtemp(join(tmpdir(), 'pixo-capture-host-'));
    const handle = await startDaemonSidecar({ app: APP_KEYS.DAEMON, base: root, ipc: join(root, 'daemon.sock'),
      mode: SIDECAR_MODES.DEV, namespace: 'capture-host', source: SIDECAR_SOURCES.TOOLS_DEV });
    try {
      const options = startDaemonRuntime.mock.lastCall?.[0] as { captureGameWeb: (input: GameWebCaptureRequest) => Promise<GameWebCaptureResult> };
      expect(await options.captureGameWeb({ url: 'http://127.0.0.1:5199/', timeoutMs: 1000, waitMs: 0 }))
        .toMatchObject({ status: 'unavailable', reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE', message: expect.stringContaining('OpenPixo desktop app') });
    } finally {
      await handle.stop(); await handle.waitUntilStopped(); await rm(root, { recursive: true, force: true });
    }
  });
});

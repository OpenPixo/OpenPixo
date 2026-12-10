import { describe, expect, it } from 'vitest';
import { mediaStillRunningMessage } from '../../src/media/wait-hint.js';

/**
 * 2026-12-11 hosted run on Windows: `media generate` handed off a still-running image with
 * only the bash form of `media wait`. OpenCode's shell there is PowerShell, which cannot parse
 * `"$PIXO_NODE_BIN" "$PIXO_BIN" …`, so the agent polled the folder with `dir concept` until the
 * loop guard stopped the run, a minute before the image landed.
 */
describe('the still-running handoff', () => {
  const base = { taskId: 'task-1', since: 1, elapsedSeconds: 25, stillRunningExitCode: 0 };

  it('names a wait command that runs in PowerShell on Windows', () => {
    const message = mediaStillRunningMessage({ ...base, platform: 'win32' });
    expect(message).toContain('`& $env:PIXO_NODE_BIN $env:PIXO_BIN media wait task-1 --since 1`');
    expect(message).toContain('`"$PIXO_NODE_BIN" "$PIXO_BIN" media wait task-1 --since 1`');
  });

  it('says the wait blocks, so the folder is never polled', () => {
    const message = mediaStillRunningMessage({ ...base, platform: 'linux' });
    expect(message).toMatch(/blocks/);
    expect(message).toMatch(/not .*(list|poll)/i);
    expect(message).not.toContain('$env:');
  });

  it('keeps saying a handoff is not a failure', () => {
    expect(mediaStillRunningMessage({ ...base, platform: 'linux' })).toContain('not a failure');
    expect(mediaStillRunningMessage({ ...base, platform: 'linux', stillRunningExitCode: 2 })).toContain('exit code 2 = still running');
  });
});

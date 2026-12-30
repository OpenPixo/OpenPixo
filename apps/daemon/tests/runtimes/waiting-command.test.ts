import type { ProcessSnapshot } from '@openpixo/platform';
import { describe, expect, it, vi } from 'vitest';
import { createWaitingCommandEnder, waitingCommands } from '../../src/runtimes/waiting-command.js';

const WORD = 1_798_608_229_665;
const PS = 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -Command "try { $OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = $OutputEncoding } catch {}; ';
const one = (pid: number, ppid: number, command: string, over: Partial<ProcessSnapshot> = {}): ProcessSnapshot => ({ pid, ppid, command, startedAtMs: WORD + 40, cpuMs: 359.375, ...over });
/** Without its processor time, as on macOS and Linux. */
const unmeasured = ({ pid, ppid, command }: ProcessSnapshot): ProcessSnapshot => ({ pid, ppid, command, startedAtMs: WORD + 40 });
/** Antigravity as it stood there: the program itself, an MCP server from its start, and the command it waits for. */
const agent = [one(1, 9, 'C:\\agy\\bin\\agy.EXE --output-format stream-json', { startedAtMs: WORD - 900_000, cpuMs: 5_000 }), one(2, 1, 'uvx blender-mcp', { startedAtMs: WORD - 890_000 }), one(3, 2, 'python.exe blender-mcp', { startedAtMs: WORD - 880_000 })];
const asking = one(4, 1, `${PS}Remove-Item -Path tools\\build_scenes.gd -Force -ErrorAction SilentlyContinue; Remove-Item -Path tools -Force -ErrorAction SilentlyContinue"`);
const pids = (command: ProcessSnapshot[], known: boolean, before = command) => waitingCommands(1, [...agent, ...before], [...agent, ...command], WORD, known).map(({ pid }) => pid);

describe('a command that waits for an answer nobody can give', () => {
  it('is the one started with the last word that does not move, and never a server of the agent', () => {
    expect(pids([asking], true)).toEqual([4]);
    expect(pids([asking], false)).toEqual([4]);
    // The window Windows gives it is no work.
    expect(pids([asking, one(5, 4, '\\??\\C:\\WINDOWS\\system32\\conhost.exe 0x4')], true)).toEqual([4]);
  });

  it.each([
    ['it uses the processor', [asking], [{ ...asking, cpuMs: 300 }]],
    ['something runs under it', [asking, one(6, 4, 'node build.js', { cpuMs: 9_000 })], [asking, one(6, 4, 'node build.js', { cpuMs: 1 })]],
    ['it was not there a moment ago', [asking], []],
    ['it belongs to another program', [{ ...asking, ppid: 77 }], [{ ...asking, ppid: 77 }]],
    ['its number went to another program meanwhile', [asking], [{ ...asking, startedAtMs: WORD - 5_000 }]],
    ['nobody knows how busy it is', [unmeasured(asking)], [unmeasured(asking)]],
  ])('is left alone when %s', (_why, now, before) => {
    expect(pids(now, false, before)).toEqual([]);
  });

  it.each([
    ['Start-Sleep -Seconds 300; Remove-Item old.txt', false],
    ['Get-Content server.log -Wait', false],
    ['Invoke-WebRequest https://example.com/big.zip -OutFile big.zip', false],
    ['rd /s old', true],
    ['Read-Host "Name"', true],
  ])('early on only a command that is known to ask counts: %s', (command, found) => {
    expect(pids([one(4, 1, `${PS}${command}"`)], true).length > 0).toBe(found);
    expect(pids([one(4, 1, `${PS}${command}"`)], false)).toEqual([4]);
  });

  it('is ended by its own start, once, and only while the agent stays silent', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stop = vi.fn(async (list: Array<number | null | undefined>) => ({ alreadyStopped: false, forcedPids: [], matchedPids: [], remainingPids: [], stoppedPids: list as number[] }));
    let word = WORD, first: number | null = null;
    const look = vi.fn(async () => [...agent, asking]);
    const end = createWaitingCommandEnder({ rootPid: () => 1, firstWordAt: () => first, lastWordAt: () => word, platform: 'win32', look, stop, betweenMs: 1 });
    expect(await end(false)).toBe(0);
    // It hung with its first word: what runs is the agent itself behind its start script, and no command.
    first = WORD + 100;
    expect(await end(false)).toBe(0);
    first = WORD - 600_000;
    expect(await end(true)).toBe(1);
    expect(stop).toHaveBeenCalledWith([4], { expectedStarts: new Map([[4, asking.startedAtMs]]) });
    look.mockImplementation(async () => { word += 1; return [...agent, asking]; });
    expect(await end(true)).toBe(0);
    look.mockRejectedValue(new Error('no list'));
    expect(await end(false)).toBe(0);
    expect(stop).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});

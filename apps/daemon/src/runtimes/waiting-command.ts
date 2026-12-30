import { captureProcessSnapshot, collectProcessTreePids, stopProcesses, type ProcessSnapshot } from '@openpixo/platform';

/**
 * A command that asks something in a window nobody sees waits for ever. `Remove-Item tools -Force` on a folder with one file
 * left in it made PowerShell ask "Are you sure?"; Antigravity had ended its turn to be woken when the command is done, printed
 * nothing for ten minutes, and the daemon stopped the whole build (2026-12-30). Ending only that command wakes the agent: it
 * reads that the command failed and goes on, as the real Antigravity did within seconds.
 */

/** So long after the agent's last word a command that is known to ask is looked for. */
export const ASKING_COMMAND_LOOK_MS = 2 * 60 * 1000;
/** Two looks at the same process so far apart: whatever works, or waits for the network, uses the processor a little. */
const BETWEEN_LOOKS_MS = 5_000;
/** The agent says "I run this" and starts it, in this order or the other. */
const STARTED_BEFORE_WORD_MS = 10_000;
/** An agent that runs into the same question again and again gets nowhere. */
const MOST_ENDED = 6;

const SHELL = /^(?:"[^"]*[\\/]|[^\s"]*[\\/]|")?(?:powershell|pwsh|cmd|bash|sh)(?:\.exe)?(?:"|\s|$)/iu;
const ASKS = /\b(?:remove-item|move-item|copy-item|rm|ri|rd|rmdir|del|erase|move|copy|pause|read-host|choice)\b|-confirm\b/iu;
const WAITS = /\b(?:sleep|start-sleep|timeout|wait|wait-\w+)\b|-wait\b/iu;
const WINDOW = /[\\/]conhost(?:\.exe)?(?:"|\s|$)/iu;

/**
 * The commands below `rootPid` that sit still: started since then, with nothing running under them, and not a
 * moment of the processor used between two looks. `asking`: only shells whose command is known to ask and says nothing of waiting.
 */
export function waitingCommands(rootPid: number, before: ProcessSnapshot[], after: ProcessSnapshot[], since: number, asking: boolean): ProcessSnapshot[] {
  const tree = new Set(collectProcessTreePids(after, [rootPid])), busy = new Set(after.filter(({ command }) => !WINDOW.test(command)).map(({ ppid }) => ppid));
  return after.filter((one) => one.pid !== rootPid && tree.has(one.pid) && !busy.has(one.pid) && !WINDOW.test(one.command)
    && one.startedAtMs !== undefined && one.startedAtMs >= since && one.cpuMs !== undefined
    && (!asking || (SHELL.test(one.command) && ASKS.test(one.command) && !WAITS.test(one.command)))
    && before.some(({ pid, startedAtMs, cpuMs }) => pid === one.pid && startedAtMs === one.startedAtMs && cpuMs === one.cpuMs));
}

/**
 * Ends them for one attempt of a run, and says how many. Only Windows tells how much of the processor a process used.
 * `firstWordAt`: nothing started before it is a command, but the agent itself behind its start script, or a server it brought along.
 */
export function createWaitingCommandEnder({ rootPid, firstWordAt, lastWordAt, platform = process.platform, look = captureProcessSnapshot, stop = stopProcesses, betweenMs = BETWEEN_LOOKS_MS }: {
  rootPid: () => number | null | undefined;
  firstWordAt: () => number | null;
  lastWordAt: () => number;
  platform?: NodeJS.Platform;
  look?: () => Promise<ProcessSnapshot[]>;
  stop?: typeof stopProcesses;
  betweenMs?: number;
}): (asking: boolean) => Promise<number> {
  let ended = 0;
  return async (asking) => {
    const root = rootPid(), word = lastWordAt(), first = firstWordAt();
    if (platform !== 'win32' || !root || first === null || ended >= MOST_ENDED) return 0;
    const since = Math.max(first, word - STARTED_BEFORE_WORD_MS);
    try {
      const before = await look();
      if (!waitingCommands(root, before, before, since, asking).length) return 0;
      await new Promise((resolve) => setTimeout(resolve, betweenMs));
      const found = waitingCommands(root, before, await look(), since, asking);
      // The agent spoke meanwhile, so it is awake.
      if (!found.length || lastWordAt() !== word) return 0;
      const { stoppedPids } = await stop(found.map(({ pid }) => pid), { expectedStarts: new Map(found.map(({ pid, startedAtMs }) => [pid, startedAtMs!])) });
      ended += stoppedPids.length;
      if (stoppedPids.length) console.warn(`[runs] ended ${stoppedPids.length} command(s) of an agent that waited for an answer nobody could give`);
      return stoppedPids.length;
    } catch (error) {
      console.warn('[runs] could not look for a command that waits for an answer', error);
      return 0;
    }
  };
}

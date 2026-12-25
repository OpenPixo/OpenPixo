/**
 * Chat-run agent CLI processes, from spawn until the next daemon start.
 *
 * Chat-run agents are spawned as their own process-group leaders (POSIX
 * `detached`) so the daemon can signal an agent's whole tree. The price is that
 * an agent does not die with the daemon: every in-daemon kill path
 * (`killChild`, `terminateProcessTree`, `shutdownActive` from the SIGINT/SIGTERM
 * handlers) needs a live daemon, and a daemon killed by SIGKILL or a V8
 * out-of-memory abort runs none of them. The reparented agent — often running
 * with auto-approved file edits — keeps working unsupervised until it exits on
 * its own or the next daemon starts. In the 2026-09-14 incident it did so on a
 * prompt truncated to the first 64 KiB, which ended right after the
 * conversation's FIRST request, and re-executed it.
 *
 * Two invariants bound that, one helper each:
 *
 * - `openCompletePromptAsStdin` — an agent receives the complete prompt or
 *   nothing, whatever happens to the daemon after the spawn.
 * - `reapLeftoverAgentProcesses` — every running agent is on record, and the
 *   next daemon start terminates the ones a dead daemon left behind.
 *
 * Windows has no process group, so each Windows agent's tree is also put in a
 * kill-on-close Job Object (`windows-job.ts`): it dies with its direct child,
 * with the run's teardown, and with the daemon.
 *
 * `spawnAgentProcess` is the one spawn path that composes them; the daemon's
 * chat-run launcher calls it instead of `child_process.spawn`.
 *
 * All files live in the run's directory under the daemon data root
 * (`<RUNTIME_DATA_DIR>/runs/<runId>`), which callers derive from
 * `RUNTIME_DATA_DIR`.
 */
import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  captureProcessSnapshot,
  isProcessAlive,
  isProcessGroupAlive,
  readProcessIdentities,
  selectOwnedProcessTree,
  stopProcesses,
  terminateProcessGroup,
  type ProcessIdentity,
} from '@openpixo/platform';
import { canContainAgentProcesses, containAgentProcessTree, type AgentProcessJob } from './windows-job.js';

const STAGED_PROMPT_PREFIX = 'agent-stdin-';
const STAGED_PROMPT_SUFFIX = '.prompt';
const AGENT_PROCESS_RECORD_PREFIX = 'agent-process-';
const AGENT_PROCESS_RECORD_SUFFIX = '.json';
const AGENT_PROCESS_RECORD_SCHEMA_VERSION = 1;
/** How often a lingering group (leader gone, descendants alive) is re-probed. */
const GROUP_RELEASE_POLL_MS = 1_000;
/** Clock slack when matching a recorded spawn time against the OS creation time. */
const IDENTITY_TOLERANCE_MS = 2_000;
/**
 * The owner's creation time is estimated from `process.uptime()`, which starts
 * a little after the OS created the process (Electron boots before Node). A
 * PID can only be recycled after its owner exited, so a generous window here
 * errs toward "owner still alive" — leaving agents alone — never toward a kill.
 */
const OWNER_IDENTITY_TOLERANCE_MS = 10_000;

/** This daemon process's creation time, on the same wall clock `ps` reports. */
const DAEMON_PROCESS_STARTED_AT_MS = Math.round(Date.now() - process.uptime() * 1000);

export type StagedPromptStdin = {
  /** Read-only descriptor to pass as the child's stdin. */
  fd: number;
  filePath: string;
  /** Close the daemon's descriptor and unlink the file (the child keeps its own). */
  releaseAfterSpawn(): void;
  /** Best-effort unlink for platforms that refuse to unlink an open file. */
  remove(): void;
};

/**
 * An agent receives the complete prompt or nothing.
 *
 * A prompt written into a stdin PIPE is only delivered while the daemon keeps
 * pumping it: the kernel buffers 64 KiB, and everything beyond that lives in
 * daemon memory until the child reads. Agent CLIs take seconds to start
 * reading, so a daemon that dies in that window hands the agent a prefix of
 * its prompt followed by EOF, and a prefix of a transcript-first prompt is a
 * different, older instruction.
 *
 * So the complete prompt is written to a 0600 file in the run's directory
 * BEFORE the child exists, and the child's stdin is that file: every byte is
 * on disk and owned by the child's descriptor from the moment it is spawned,
 * whatever happens to the daemon afterwards. The daemon closes its descriptor
 * and unlinks the file right after spawn; the startup sweep removes any file a
 * dead daemon staged but never handed over.
 *
 * Throws when the prompt cannot be staged — the run then fails before any
 * child exists, which is the "nothing" half of the invariant.
 */
export function openCompletePromptAsStdin(runDir: string, prompt: string): StagedPromptStdin {
  fs.mkdirSync(runDir, { recursive: true });
  const filePath = path.join(runDir, `${STAGED_PROMPT_PREFIX}${randomUUID()}${STAGED_PROMPT_SUFFIX}`);
  fs.writeFileSync(filePath, prompt, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  let fd: number;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch (error) {
    try { fs.unlinkSync(filePath); } catch { /* best-effort */ }
    throw error;
  }
  let fdOpen = true;
  const remove = () => {
    try { fs.unlinkSync(filePath); } catch { /* already gone, or still open on Windows */ }
  };
  return {
    fd,
    filePath,
    releaseAfterSpawn() {
      if (fdOpen) {
        fdOpen = false;
        try { fs.closeSync(fd); } catch { /* best-effort */ }
      }
      remove();
    },
    remove,
  };
}

export type AgentProcessRecord = {
  schemaVersion: typeof AGENT_PROCESS_RECORD_SCHEMA_VERSION;
  runId: string;
  pid: number;
  /** POSIX process group the agent leads; null on Windows. */
  processGroupId: number | null;
  /** Daemon wall clock immediately before and after `spawn()` returned. */
  spawnedAtMs: number;
  spawnReturnedAtMs: number;
  launchPath: string;
  /** The daemon that spawned the agent, identified by PID + creation time. */
  ownerPid: number;
  ownerStartedAtMs: number;
};

export function agentProcessRecordPath(runDir: string, pid: number): string {
  return path.join(runDir, `${AGENT_PROCESS_RECORD_PREFIX}${pid}${AGENT_PROCESS_RECORD_SUFFIX}`);
}

/** Durably record a live agent process so a later daemon can reap it. */
export function writeAgentProcessRecord(runDir: string, record: AgentProcessRecord): string {
  const filePath = agentProcessRecordPath(runDir, record.pid);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  fs.mkdirSync(runDir, { recursive: true });
  try {
    fs.writeFileSync(tempPath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    try { fs.unlinkSync(tempPath); } catch { /* best-effort */ }
    throw error;
  }
  return filePath;
}

type AgentProcessContext = {
  processGroupId: number | null;
  runDir: string;
  runId: string;
  launchPath: string;
  spawnedAtMs: number;
  spawnReturnedAtMs: number;
  /** Windows: the job holding the agent's tree, when one could be made. */
  job: AgentProcessJob | null;
};

/**
 * Every running agent is on record until its whole process group is gone.
 *
 * The record is the only way a daemon started after this one dies can find the
 * agent (`reapLeftoverAgentProcesses`), so an agent that cannot be recorded is
 * not allowed to run: it is killed at once and this throws, failing the run
 * instead of starting an agent no later daemon could stop.
 *
 * The record is removed only when the whole group is gone, not when the direct
 * child exits: descendants that outlive the CLI are exactly what a group kill
 * exists for, and a PID number cannot be recycled while its group still has
 * members. On Windows, where there is no group, a contained tree's record is
 * removed once its job has closed (which kills every member); an uncontained
 * tree's record goes when the direct child exits, as before.
 *
 * Only a real OS child is ever recorded. Signalling a PID this daemon did not
 * create is the hazard the reaper's identity checks guard against, so an
 * object that merely looks like a child (no `ChildProcess`, no live PID)
 * records nothing.
 */
export function recordOwnedProcessUntilGroupExits(child: ChildProcess, context: AgentProcessContext): void {
  const pid = child.pid;
  if (
    !(child instanceof ChildProcess)
    || typeof pid !== 'number'
    || !Number.isSafeInteger(pid)
    || pid <= 0
  ) {
    return;
  }
  let recordPath: string;
  try {
    recordPath = writeAgentProcessRecord(context.runDir, {
      schemaVersion: AGENT_PROCESS_RECORD_SCHEMA_VERSION,
      runId: context.runId,
      pid,
      processGroupId: context.processGroupId,
      spawnedAtMs: context.spawnedAtMs,
      spawnReturnedAtMs: context.spawnReturnedAtMs,
      launchPath: context.launchPath,
      ownerPid: process.pid,
      ownerStartedAtMs: DAEMON_PROCESS_STARTED_AT_MS,
    });
  } catch (error) {
    try {
      if (context.processGroupId != null) process.kill(-context.processGroupId, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      // Already gone.
    }
    throw new Error(
      `could not record agent process ${pid}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  // A late job-close callback may race a replacement with the same PID.
  const releaseOwnRecord = () => {
    try {
      const current = readAgentProcessRecord(recordPath);
      if (current?.runId === context.runId && current.spawnedAtMs === context.spawnedAtMs && current.ownerPid === process.pid) {
        fs.unlinkSync(recordPath);
      }
    } catch { /* best-effort */ }
  };
  let released = false;
  let waitingForJob = false;
  let timer: NodeJS.Timeout | null = null;
  const removeRecordWhenGroupIsGone = () => {
    if (released || waitingForJob) return;
    if (context.processGroupId != null && isProcessGroupAlive(context.processGroupId)) {
      if (timer) return; // `exit` and `close` both land here; poll once.
      timer = setTimeout(() => {
        timer = null;
        removeRecordWhenGroupIsGone();
      }, GROUP_RELEASE_POLL_MS);
      timer.unref?.();
      return;
    }
    if (context.job) {
      waitingForJob = true;
      void context.job.settled.then(() => {
        released = true;
        releaseOwnRecord();
      });
      return;
    }
    released = true;
    releaseOwnRecord();
  };
  child.once('exit', removeRecordWhenGroupIsGone);
  // Test doubles and some failure paths only ever emit `close`.
  child.once('close', removeRecordWhenGroupIsGone);
}

export type AgentProcessStdin = 'pipe' | 'ignore' | { readonly prompt: string };

export type SpawnAgentProcessRequest = {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  windowsVerbatimArguments?: boolean | undefined;
  /**
   * `'pipe'` for runtimes that speak a framed protocol on stdin (stream-json,
   * JSON-RPC) — a truncated frame is unparseable, so those cannot act on a
   * partial prompt — `'ignore'` for argv/file prompts, and `{ prompt }` for
   * runtimes that read a plain-text prompt from stdin.
   */
  stdin: AgentProcessStdin;
  /** `<RUNTIME_DATA_DIR>/runs/<runId>`: holds the staged prompt and the process record. */
  runDir: string;
  runId: string;
};

export type SpawnedAgentProcess = {
  child: ChildProcess;
  /** POSIX process group the agent leads (its own PID); null on Windows. */
  processGroupId: number | null;
  /** The whole prompt was handed over as the child's stdin at spawn. */
  promptDeliveredAtSpawn: boolean;
};

/** Windows checks a program before it starts it, about 10 ms per megabyte: 0.2 s from here on. */
const LARGE_PROGRAM_BYTES = 16 * 1024 * 1024;
/** cmd.exe reads at most 8,191 characters. */
const CMD_LINE_LIMIT = 8_000;

/**
 * What Node really starts. `spawn()` returns only once Windows has checked and
 * created the process, so a large agent program (opencode, codex and agy are
 * 180 to 390 MB) stopped the whole daemon for 1.5 to 4 seconds. cmd.exe is
 * small and does that waiting instead, as it already did for `.cmd` installs;
 * stdin, output, exit code and the job pass through it.
 *
 * Started directly where cmd.exe could change what arrives (it cuts a line at a
 * line break, fills in `%NAME%` and cannot work in a network folder), where no
 * job would end the agent when the cmd.exe around it goes, and where the PC does
 * not let cmd.exe run anything.
 */
function programToStart(request: SpawnAgentProcessRequest): Pick<SpawnAgentProcessRequest, 'command' | 'args' | 'windowsVerbatimArguments'> {
  const { command, args, cwd } = request;
  if (process.platform !== 'win32' || request.windowsVerbatimArguments || !/\.exe$/iu.test(command)) return request;
  if (cwd.startsWith('\\\\') || [command, ...args].some((part) => /[%\r\n\0]/u.test(part)) || !canContainAgentProcesses()) return request;
  try {
    if (fs.statSync(command).size < LARGE_PROGRAM_BYTES) return request;
  } catch {
    return request; // Missing: the direct start says so.
  }
  // Quoted the way Node quotes for a program, then every character cmd.exe acts on made plain.
  const line = [`"${command}"`, ...args.map((arg) => quoteProgramArg(arg).replace(/[()!^"<>&|]/gu, '^$&'))].join(' ');
  const shell = process.env.ComSpec ?? 'cmd.exe';
  const shellArgs = ['/d', '/v:off', '/s', '/c', `"${line}"`];
  if (`"${shell}" ${shellArgs.join(' ')}`.length > CMD_LINE_LIMIT || !shellRuns(shell)) return request;
  return { command: shell, args: shellArgs, windowsVerbatimArguments: true };
}

const shells = new Map<string, boolean>();
/**
 * A school or a company can switch cmd.exe off. It then starts, runs nothing and
 * waits for a key, and no agent would ever answer. Asked once: about 20 ms.
 */
function shellRuns(shell: string): boolean {
  let runs = shells.get(shell);
  if (runs === undefined) {
    runs = spawnSync(shell, ['/d', '/c', 'exit 7'], { stdio: 'ignore', windowsHide: true, timeout: 2_000 }).status === 7;
    shells.set(shell, runs);
  }
  return runs;
}

function quoteProgramArg(arg: string): string {
  if (arg !== '' && !/[\s"]/u.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/gu, '$1$1\\"').replace(/\\+$/u, '$&$&')}"`;
}

/**
 * Spawn one chat-run agent CLI: a plain-text prompt is its complete
 * file-backed stdin from the first instruction, and the agent is on record
 * for the next daemon's startup reaper for as long as its group runs. POSIX
 * agents lead their own process group so cancellation can signal the whole
 * tree; Windows agents' trees are put in a kill-on-close job instead.
 */
export function spawnAgentProcess(request: SpawnAgentProcessRequest): SpawnedAgentProcess {
  const detached = process.platform !== 'win32';
  const staged = typeof request.stdin === 'object'
    ? openCompletePromptAsStdin(request.runDir, request.stdin.prompt)
    : null;
  const stdin = staged ? staged.fd : (request.stdin as 'pipe' | 'ignore');
  const program = programToStart(request);
  const spawnedAtMs = Date.now();
  let child: ChildProcess;
  try {
    child = spawn(program.command, [...program.args], {
      env: request.env,
      stdio: [stdin, 'pipe', 'pipe'],
      cwd: request.cwd,
      shell: false,
      detached,
      // The packaged daemon has no console, so Windows would give each agent CLI
      // its own visible one. A hidden console is inherited by whatever the agent runs.
      windowsHide: true,
      // Required when invocation wraps a Windows .cmd/.bat shim through
      // cmd.exe; without this, Node re-escapes the inner command line and
      // breaks paths containing spaces (issue #315).
      windowsVerbatimArguments: program.windowsVerbatimArguments,
    });
  } finally {
    staged?.releaseAfterSpawn();
  }
  const spawnReturnedAtMs = Date.now();
  if (staged) {
    // Windows cannot always unlink a file the child still holds open.
    child.once('close', staged.remove);
    child.once('error', staged.remove);
  }
  const processGroupId = detached && typeof child.pid === 'number' ? child.pid : null;
  // Windows: no group to signal, so the tree goes in a kill-on-close job. The
  // run does not wait for it; see windows-job.ts.
  const job = detached ? null : containAgentProcessTree(child, { spawnedAtMs, spawnReturnedAtMs });
  recordOwnedProcessUntilGroupExits(child, {
    job,
    processGroupId,
    runDir: request.runDir,
    runId: request.runId,
    launchPath: request.command,
    spawnedAtMs,
    spawnReturnedAtMs,
  });
  return { child, processGroupId, promptDeliveredAtSpawn: staged != null };
}

export type LeftoverAgentVerdict =
  /** Written by this daemon: it is live work, not a leftover. */
  | 'own'
  /** The daemon that spawned it is still running (another daemon on this data root). */
  | 'owner_alive'
  /** The recorded process no longer exists. */
  | 'gone'
  /** The PID is alive but belongs to a different process now. */
  | 'identity_mismatch'
  /** Alive, but its identity could not be read; left alone and kept on record. */
  | 'unverifiable'
  /** The recorded agent is still running without its daemon: terminate it. */
  | 'reap';

function withinSpawnWindow(
  identity: ProcessIdentity | undefined,
  earliestMs: number,
  latestMs: number,
  toleranceMs = IDENTITY_TOLERANCE_MS,
): boolean {
  if (!identity || typeof identity.startedAtMs !== 'number') return false;
  const slack = toleranceMs + identity.startedAtResolutionMs;
  return identity.startedAtMs >= earliestMs - slack && identity.startedAtMs <= latestMs + toleranceMs;
}

/**
 * Decide what a surviving agent-process record means. Pure apart from the
 * injected probes so the identity rules are testable without real processes.
 * Only a process whose OS creation time falls inside the recorded spawn window
 * (and, on POSIX, that still leads the recorded group) is treated as ours.
 */
export async function classifyLeftoverAgentRecord(
  record: AgentProcessRecord,
  probes: {
    selfPid?: number;
    selfStartedAtMs?: number;
    isAlive?: (pid: number) => boolean;
    readIdentities?: (pids: number[]) => Promise<Map<number, ProcessIdentity>>;
  } = {},
): Promise<LeftoverAgentVerdict> {
  const selfPid = probes.selfPid ?? process.pid;
  const selfStartedAtMs = probes.selfStartedAtMs ?? DAEMON_PROCESS_STARTED_AT_MS;
  const isAlive = probes.isAlive ?? isProcessAlive;
  const readIdentities = probes.readIdentities ?? readProcessIdentities;
  if (record.ownerPid === selfPid) {
    // Our PID, our start time: live work of this daemon. Our PID with another
    // start time: the recording daemon is certainly gone and this daemon was
    // handed its recycled PID, so the record is judged like any other.
    if (Math.abs(record.ownerStartedAtMs - selfStartedAtMs) <= OWNER_IDENTITY_TOLERANCE_MS) return 'own';
  }
  const ownerAlive = record.ownerPid !== selfPid && isAlive(record.ownerPid);
  const agentAlive = isAlive(record.pid);
  if (!ownerAlive && !agentAlive) return 'gone';
  let identities: Map<number, ProcessIdentity>;
  try {
    identities = await readIdentities([
      ...(ownerAlive ? [record.ownerPid] : []),
      ...(agentAlive ? [record.pid] : []),
    ]);
  } catch {
    return 'unverifiable';
  }
  if (ownerAlive) {
    const owner = identities.get(record.ownerPid);
    if (!owner) return 'unverifiable';
    if (withinSpawnWindow(owner, record.ownerStartedAtMs, record.ownerStartedAtMs, OWNER_IDENTITY_TOLERANCE_MS)) {
      return 'owner_alive';
    }
  }
  if (!agentAlive) return 'gone';
  const agent = identities.get(record.pid);
  if (!agent) return 'unverifiable';
  if (!withinSpawnWindow(agent, record.spawnedAtMs, record.spawnReturnedAtMs)) return 'identity_mismatch';
  if (
    process.platform !== 'win32'
    && record.processGroupId != null
    && agent.processGroupId !== record.processGroupId
  ) {
    return 'identity_mismatch';
  }
  return 'reap';
}

function readAgentProcessRecord(filePath: string): AgentProcessRecord | null {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<AgentProcessRecord> | null;
    if (
      !value
      || value.schemaVersion !== AGENT_PROCESS_RECORD_SCHEMA_VERSION
      || typeof value.runId !== 'string'
      || !Number.isSafeInteger(value.pid) || value.pid! < 1 || value.pid === process.pid
      || !Number.isSafeInteger(value.ownerPid) || value.ownerPid! < 1
      || (value.processGroupId != null && value.processGroupId !== value.pid)
      || typeof value.spawnedAtMs !== 'number'
      || typeof value.spawnReturnedAtMs !== 'number'
      || value.spawnedAtMs <= 0 || value.spawnReturnedAtMs < value.spawnedAtMs || value.spawnReturnedAtMs - value.spawnedAtMs > 60_000
      || typeof value.ownerStartedAtMs !== 'number'
    ) {
      return null;
    }
    return value as AgentProcessRecord;
  } catch {
    return null;
  }
}

async function terminateLeftoverAgent(
  record: AgentProcessRecord,
  options: { termGraceMs: number; killGraceMs: number },
): Promise<{ forced: boolean; survived: boolean }> {
  if (process.platform !== 'win32' && record.processGroupId != null) {
    const result = await terminateProcessGroup(record.processGroupId, options);
    return { forced: result.forced, survived: result.survived };
  }
  // Windows: no groups. Expand the tree only through processes whose creation
  // time proves they descend from the verified root.
  const identities = await readProcessIdentities([record.pid]);
  const root = identities.get(record.pid);
  if (!root || typeof root.startedAtMs !== 'number') return { forced: false, survived: false };
  if (!withinSpawnWindow(root, record.spawnedAtMs, record.spawnReturnedAtMs) || root.ppid !== record.ownerPid) {
    return { forced: false, survived: false };
  }
  const tree = selectOwnedProcessTree(
    [{ pid: root.pid, ppid: root.ppid, command: root.command, startedAtMs: root.startedAtMs }],
    await captureProcessSnapshot(),
  );
  const result = await stopProcesses(tree.map((entry) => entry.pid), {
    ...options, expectedStarts: new Map(tree.map(entry => [entry.pid, entry.startedAtMs!])),
  });
  return { forced: result.forcedPids.length > 0, survived: result.remainingPids.length > 0 };
}

export type LeftoverAgentReapResult = {
  reaped: Array<{ runId: string; pid: number; processGroupId: number | null; forced: boolean; survived: boolean }>;
  skipped: Array<{ runId: string; pid: number; verdict: LeftoverAgentVerdict }>;
  stagedPromptsRemoved: number;
};

/**
 * Startup reconciliation reaps leftovers.
 *
 * A record that survives in a run directory means its daemon never saw that
 * agent's group end: the daemon died, and nothing else stops an agent that
 * outlived it. The daemon calls this once, early in startup and without
 * blocking it; every record is checked whatever became of its run (a run a
 * previous start already reconciled as failed can still have a live agent).
 * Only an agent that is alive AND provably the process that was spawned is
 * terminated: its OS creation time must fall inside the recorded spawn window
 * and, on POSIX, it must still lead the recorded group. A PID recycled by an
 * unrelated process fails that check and is left alone. Records of a
 * still-running owner daemon (two daemons on one data root) are left in
 * place, and so are unverifiable ones and groups that survived termination,
 * so the next start retries them.
 *
 * Each verified leftover is terminated as soon as the scan finds it, without
 * waiting for the others, so N of them cost one grace period rather than N.
 *
 * Also removes staged prompt files that a previous daemon wrote but never
 * handed to a child (it died between staging and spawn).
 */
export async function reapLeftoverAgentProcesses(options: {
  runsLogDir: string;
  /** Files staged before this instant belong to a previous daemon. */
  daemonStartedAtMs?: number;
  termGraceMs?: number;
  killGraceMs?: number;
}): Promise<LeftoverAgentReapResult> {
  const daemonStartedAtMs = options.daemonStartedAtMs ?? DAEMON_PROCESS_STARTED_AT_MS;
  const terminateOptions = {
    termGraceMs: options.termGraceMs ?? 2_000,
    killGraceMs: options.killGraceMs ?? 1_000,
  };
  const result: LeftoverAgentReapResult = { reaped: [], skipped: [], stagedPromptsRemoved: 0 };
  let runEntries: fs.Dirent[] = [];
  try {
    runEntries = await fs.promises.readdir(options.runsLogDir, { withFileTypes: true });
  } catch {
    return result;
  }
  const reapLeftover = async (record: AgentProcessRecord, filePath: string): Promise<void> => {
    const outcome = await terminateLeftoverAgent(record, terminateOptions).catch((error: unknown) => {
      console.warn('[agent-process] could not terminate leftover agent', {
        runId: record.runId,
        pid: record.pid,
        error: error instanceof Error ? error.message : String(error),
      });
      return { forced: false, survived: true };
    });
    result.reaped.push({
      runId: record.runId,
      pid: record.pid,
      processGroupId: record.processGroupId,
      ...outcome,
    });
    if (!outcome.survived) {
      try { await fs.promises.unlink(filePath); } catch { /* best-effort */ }
    }
  };
  const terminations: Array<Promise<void>> = [];
  for (const runEntry of runEntries) {
    if (!runEntry.isDirectory()) continue;
    const runDir = path.join(options.runsLogDir, runEntry.name);
    let names: string[] = [];
    try {
      names = await fs.promises.readdir(runDir);
    } catch {
      continue;
    }
    for (const name of names) {
      const filePath = path.join(runDir, name);
      if (name.startsWith(STAGED_PROMPT_PREFIX) && name.endsWith(STAGED_PROMPT_SUFFIX)) {
        try {
          const stat = await fs.promises.stat(filePath);
          if (stat.mtimeMs < daemonStartedAtMs) {
            await fs.promises.unlink(filePath);
            result.stagedPromptsRemoved += 1;
          }
        } catch {
          // Raced with its owner, or already removed.
        }
        continue;
      }
      if (!name.startsWith(AGENT_PROCESS_RECORD_PREFIX) || !name.endsWith(AGENT_PROCESS_RECORD_SUFFIX)) {
        continue;
      }
      const record = readAgentProcessRecord(filePath);
      if (!record) {
        try { await fs.promises.unlink(filePath); } catch { /* best-effort */ }
        continue;
      }
      const verdict = await classifyLeftoverAgentRecord(record);
      if (verdict === 'reap') {
        terminations.push(reapLeftover(record, filePath));
        continue;
      }
      result.skipped.push({ runId: record.runId, pid: record.pid, verdict });
      if (verdict === 'gone' || verdict === 'identity_mismatch') {
        try { await fs.promises.unlink(filePath); } catch { /* best-effort */ }
      }
    }
  }
  await Promise.all(terminations);
  return result;
}

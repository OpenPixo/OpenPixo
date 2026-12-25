/**
 * Windows agent process trees live in a Job Object that kills them when it closes.
 *
 * Invariant: on Windows, once an agent's tree is contained, no process in it
 * outlives the earliest of (a) the agent's direct child exiting, (b) the run
 * closing the job (cancel, retry teardown, shutdown), or (c) the daemon — or
 * the helper holding the job — dying. Every process the contained child starts
 * later joins the job by itself.
 *
 * POSIX agents lead their own process group and are signalled as a group;
 * Windows has no such group, so before this a `.cmd` wrapper or an agent CLI
 * that exited left its dev servers, node scripts and background shells running
 * with nobody to stop them. libuv already puts each direct child in a
 * kill-on-close job of its own, but with silent breakaway, so grandchildren
 * escape it.
 *
 * Node has no Job Object API and the daemon ships no FFI, so one small helper
 * per daemon (`powershell.exe` compiling the C# below with `Add-Type`) owns the
 * jobs. It is started on the first Windows agent spawn and ends after it has
 * held no job for a while. The daemon never waits for it: an agent runs at
 * once, and the helper assigns it when ready (~1 s for a cold helper, a few ms
 * for a warm one). Processes the agent started before that are found in a
 * process snapshot and assigned too, following a parent link only from an
 * older parent to a newer child, so a recycled PID never pulls an unrelated
 * process in. A tree whose direct child has already exited at assignment has
 * its orphans assigned and is closed at once.
 *
 * The helper holds the only handle to each job. It closes a job when the job's
 * root exits or the daemon says so, and exits — closing every job — when the
 * daemon dies or closes its stdin. A helper that cannot start (PowerShell
 * missing, or `Add-Type` blocked by policy) is reported once and the daemon
 * keeps its previous behaviour: process-tree snapshots on cancel and the
 * startup reaper.
 *
 * Known gap: a process the agent started before assignment whose parent
 * already exited by then cannot be linked to the tree and is not assigned.
 */
import { ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';

/** What became of a job's processes. */
export type AgentJobOutcome =
  /** The job was closed: every process it held has been terminated. */
  | 'closed'
  /** The tree was never contained (no helper, or assignment refused). */
  | 'not_contained';

export type AgentProcessJob = {
  /** Resolves true once the helper has put the tree in the job, false if it never will. */
  readonly contained: Promise<boolean>;
  /** Resolves once no process the job held can still run, or once it is known the tree was never contained. */
  readonly settled: Promise<AgentJobOutcome>;
  /** Terminate every process in the job now. Resolves like `settled`, or `not_contained` after a timeout. */
  close(): Promise<AgentJobOutcome>;
};

/** Spawn clock slack: the root's creation time lies between these bounds around `spawn()`. */
const ROOT_CREATED_NOT_BEFORE_MS = 1_000;
const ROOT_CREATED_NOT_AFTER_MS = 5_000;
const HELPER_READY_TIMEOUT_MS = 20_000;
const HELPER_IDLE_EXIT_MS = 60_000;
const CLOSE_CONFIRM_TIMEOUT_MS = 5_000;
/** A helper that dies this many times after becoming ready is not restarted. */
const MAX_HELPER_CRASHES = 3;

const HELPER_SOURCE = String.raw`
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class OpenPixoAgentJobs {
  const uint KILL_ON_JOB_CLOSE = 0x2000;
  const int ExtendedLimitInformation = 9;
  const uint PROCESS_TERMINATE = 0x0001, PROCESS_SET_QUOTA = 0x0100, PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, SYNCHRONIZE = 0x00100000;
  const uint WAIT_TIMEOUT = 0x102, INFINITE = 0xFFFFFFFF;

  [StructLayout(LayoutKind.Sequential)]
  struct BasicLimit { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)]
  struct IoCounters { public ulong a, b, c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedLimit { public BasicLimit Basic; public IoCounters Io; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
  [StructLayout(LayoutKind.Sequential)]
  struct Accounting { public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime; public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry { public uint size, usage, pid; public UIntPtr heap; public uint module, threads, parent; public int priority; public uint flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe; }

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimit info, uint length);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out Accounting info, uint length, IntPtr returned);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint exitCode);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  static readonly object Gate = new object();
  static readonly Dictionary<string, IntPtr> Jobs = new Dictionary<string, IntPtr>();
  static TextWriter Out;

  static void Say(string line) { lock (Gate) { Out.WriteLine(line); Out.Flush(); } }

  // Holding the only handle to every job, this process closing kills them all.
  public static void Run(int ownerPid) {
    Out = new StreamWriter(Console.OpenStandardOutput());
    IntPtr owner = OpenProcess(SYNCHRONIZE, false, (uint)ownerPid);
    if (owner == IntPtr.Zero) Environment.Exit(3);
    var watcher = new Thread(() => { WaitForSingleObject(owner, INFINITE); Environment.Exit(0); });
    watcher.IsBackground = true; watcher.Start();
    Say("ready");
    var input = new StreamReader(Console.OpenStandardInput());
    string line;
    while ((line = input.ReadLine()) != null) {
      var parts = line.Trim().Split(' ');
      try {
        if (parts.Length == 5 && parts[0] == "assign") Assign(parts[1], uint.Parse(parts[2]), long.Parse(parts[3]), long.Parse(parts[4]));
        else if (parts.Length == 2 && parts[0] == "close") Close(parts[1]);
      } catch (Exception error) {
        if (parts.Length > 1) { Say("failed " + parts[1] + " " + error.Message.Replace('\r', ' ').Replace('\n', ' ')); Close(parts[1]); }
      }
    }
    Environment.Exit(0);
  }

  static long CreatedAt(IntPtr process) {
    long created, exited, kernel, user;
    return GetProcessTimes(process, out created, out exited, out kernel, out user) ? created : 0;
  }

  static long FileTime(long unixMs) { return DateTimeOffset.FromUnixTimeMilliseconds(unixMs).UtcDateTime.ToFileTimeUtc(); }

  static void Assign(string id, uint rootPid, long notBeforeMs, long notAfterMs) {
    IntPtr job = CreateJobObjectW(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw new Win32Exception();
    var limits = new ExtendedLimit();
    limits.Basic.LimitFlags = KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job, ExtendedLimitInformation, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimit)))) {
      var error = new Win32Exception(); CloseHandle(job); throw error;
    }
    lock (Gate) Jobs[id] = job;
    long floor = FileTime(notBeforeMs), ceiling = FileTime(notAfterMs);
    IntPtr root = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE | SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, false, rootPid);
    long rootCreated = root != IntPtr.Zero ? CreatedAt(root) : 0;
    bool rootIsOurs = rootCreated != 0 && rootCreated >= floor && rootCreated <= ceiling;
    // A process holding the root's PID that is not our root: our root's own
    // children were all created before it was.
    long rootChildrenBefore = root != IntPtr.Zero && !rootIsOurs && rootCreated != 0 ? rootCreated : long.MaxValue;
    if (!rootIsOurs && root != IntPtr.Zero) { CloseHandle(root); root = IntPtr.Zero; }
    bool rootRunning = rootIsOurs && WaitForSingleObject(root, 0) == WAIT_TIMEOUT;
    if (rootRunning && !AssignProcessToJobObject(job, root)) {
      var error = new Win32Exception();
      if (WaitForSingleObject(root, 0) == WAIT_TIMEOUT) { CloseHandle(root); throw error; }
      rootRunning = false;
    }
    int members = (rootRunning ? 1 : 0) + AssignDescendants(job, rootPid, rootIsOurs ? rootCreated : floor, floor, rootChildrenBefore);
    Say("assigned " + id + " " + members);
    if (!rootRunning) {
      if (root != IntPtr.Zero) CloseHandle(root);
      Close(id);
      return;
    }
    var waiter = new Thread(() => { WaitForSingleObject(root, INFINITE); CloseHandle(root); Close(id); });
    waiter.IsBackground = true; waiter.Start();
  }

  // Processes the root started before it joined the job are not in it. Walk
  // the snapshot from the root, following a link only from an older parent to
  // a newer child, until a pass finds nobody new.
  static int AssignDescendants(IntPtr job, uint rootPid, long rootCreated, long floor, long rootChildrenBefore) {
    var tree = new Dictionary<uint, long>(); tree[rootPid] = rootCreated;
    int assigned = 0;
    for (int pass = 0; pass < 8; pass++) {
      int found = 0;
      foreach (var entry in Snapshot()) {
        long parentCreated;
        if (tree.ContainsKey(entry.Key) || !tree.TryGetValue(entry.Value, out parentCreated)) continue;
        IntPtr process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, false, entry.Key);
        if (process == IntPtr.Zero) continue;
        try {
          long created = CreatedAt(process);
          if (created == 0 || created < floor || created < parentCreated) continue;
          if (entry.Value == rootPid && created >= rootChildrenBefore) continue;
          tree[entry.Key] = created; found++;
          bool inJob;
          if (IsProcessInJob(process, job, out inJob) && inJob) continue;
          if (AssignProcessToJobObject(job, process)) assigned++;
        } finally { CloseHandle(process); }
      }
      if (found == 0) break;
    }
    return assigned;
  }

  static List<KeyValuePair<uint, uint>> Snapshot() {
    var result = new List<KeyValuePair<uint, uint>>();
    IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
    if (snapshot == new IntPtr(-1)) return result;
    try {
      var entry = new Entry(); entry.size = (uint)Marshal.SizeOf(typeof(Entry));
      if (!Process32FirstW(snapshot, ref entry)) return result;
      do result.Add(new KeyValuePair<uint, uint>(entry.pid, entry.parent)); while (Process32NextW(snapshot, ref entry));
    } finally { CloseHandle(snapshot); }
    return result;
  }

  static void Close(string id) {
    IntPtr job;
    lock (Gate) { if (!Jobs.TryGetValue(id, out job)) return; Jobs.Remove(id); }
    TerminateJobObject(job, 1);
    // Termination is asynchronous; report "closed" once no member still runs.
    for (int waited = 0; waited < 2000; waited += 10) {
      Accounting info;
      if (!QueryInformationJobObject(job, 1, out info, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero) || info.ActiveProcesses == 0) break;
      Thread.Sleep(10);
    }
    CloseHandle(job);
    Say("closed " + id);
  }
}
`;

type JobState = {
  id: string;
  assigned: boolean;
  markContained(contained: boolean): void;
  contained: Promise<boolean>;
  outcome: AgentJobOutcome | null;
  settle(outcome: AgentJobOutcome): void;
  settled: Promise<AgentJobOutcome>;
};

type Helper = {
  process: ChildProcess;
  ready: boolean;
  /** Lines written before `ready`; flushed in order once it is. */
  queued: string[];
  jobs: Map<string, JobState>;
  idleTimer: NodeJS.Timeout | null;
};

let helper: Helper | null = null;
let unavailable = false;
let crashes = 0;
let nextJobId = 1;
const warned = new Set<string>();
const jobsByChild = new WeakMap<ChildProcess, AgentProcessJob>();
let helperCommandOverride: string | null = null;

function warnOnce(kind: string, message: string, detail?: Record<string, unknown>): void {
  if (warned.has(kind)) return;
  warned.add(kind);
  console.warn(`[windows-job] ${message}`, detail ?? {});
}

function powershellPath(): string {
  if (helperCommandOverride) return helperCommandOverride;
  const systemRoot = process.env.SystemRoot || process.env.windir;
  return systemRoot
    ? path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
}

function settleAll(state: Helper, outcomeFor: (job: JobState) => AgentJobOutcome): void {
  for (const job of state.jobs.values()) job.settle(outcomeFor(job));
  state.jobs.clear();
}

function scheduleIdleExit(state: Helper): void {
  if (state.idleTimer || state.jobs.size > 0) return;
  state.idleTimer = setTimeout(() => {
    state.idleTimer = null;
    if (state.jobs.size === 0 && helper === state) {
      helper = null;
      state.process.stdin?.end();
    }
  }, HELPER_IDLE_EXIT_MS);
  state.idleTimer.unref?.();
}

function write(state: Helper, line: string): void {
  if (!state.ready) {
    state.queued.push(line);
    return;
  }
  try {
    state.process.stdin?.write(`${line}\n`);
  } catch {
    // The exit handler settles every job.
  }
}

function startHelper(): Helper | null {
  let child: ChildProcess;
  try {
    child = spawn(powershellPath(), [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference='Stop'; Add-Type -TypeDefinition $env:PIXO_AGENT_JOB_HELPER_SOURCE; [OpenPixoAgentJobs]::Run(${process.pid})`,
    ], {
      env: { ...process.env, PIXO_AGENT_JOB_HELPER_SOURCE: HELPER_SOURCE },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    unavailable = true;
    warnOnce('start', 'could not start the agent job helper; agent process trees are not contained', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
  const state: Helper = { process: child, ready: false, queued: [], jobs: new Map(), idleTimer: null };
  let stderr = '';
  let stdout = '';
  child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-2_000); });
  child.stdout?.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    let newline: number;
    while ((newline = stdout.indexOf('\n')) >= 0) {
      const line = stdout.slice(0, newline).trim();
      stdout = stdout.slice(newline + 1);
      onHelperLine(state, line);
    }
  });
  const readyTimer = setTimeout(() => {
    if (state.ready) return;
    warnOnce('ready', 'the agent job helper did not start in time; agent process trees are not contained');
    child.kill();
  }, HELPER_READY_TIMEOUT_MS);
  readyTimer.unref?.();
  const onGone = (error?: Error) => {
    clearTimeout(readyTimer);
    if (state.idleTimer) clearTimeout(state.idleTimer);
    if (helper === state) helper = null;
    if (!state.ready) {
      unavailable = true;
      warnOnce('start', 'the agent job helper could not start; agent process trees are not contained', {
        ...(error ? { error: error.message } : { exitCode: child.exitCode }),
        stderr: stderr.trim().slice(0, 500),
      });
    } else if (state.jobs.size > 0) {
      crashes += 1;
      if (crashes >= MAX_HELPER_CRASHES) unavailable = true;
      warnOnce('crash', 'the agent job helper exited while holding jobs; their processes were terminated', {
        exitCode: child.exitCode,
      });
    }
    // The helper held the only handle to each job, so its exit closed every
    // job it had assigned.
    settleAll(state, (job) => (job.assigned ? 'closed' : 'not_contained'));
  };
  child.once('error', onGone);
  child.once('exit', () => onGone());
  child.stdin?.on('error', () => { /* exit handler settles */ });
  child.unref();
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    (stream as unknown as { unref?: () => void } | null)?.unref?.();
  }
  return state;
}

function onHelperLine(state: Helper, line: string): void {
  if (line === 'ready') {
    state.ready = true;
    const queued = state.queued.splice(0);
    for (const entry of queued) write(state, entry);
    return;
  }
  const [verb, id, ...rest] = line.split(' ');
  const job = id ? state.jobs.get(id) : undefined;
  if (!job) return;
  if (verb === 'assigned') {
    job.assigned = true;
    job.markContained(true);
  } else if (verb === 'closed') {
    state.jobs.delete(job.id);
    job.settle(job.assigned ? 'closed' : 'not_contained');
    scheduleIdleExit(state);
  } else if (verb === 'failed') {
    state.jobs.delete(job.id);
    warnOnce('assign', 'could not put an agent process tree in a job; it is not contained', { error: rest.join(' ') });
    job.settle(job.assigned ? 'closed' : 'not_contained');
    scheduleIdleExit(state);
  }
}

function currentHelper(): Helper | null {
  if (unavailable) return null;
  if (!helper) helper = startHelper();
  return helper;
}

/** False once the helper is known not to work on this PC. */
export function canContainAgentProcesses(): boolean {
  return !unavailable;
}

/**
 * Put a freshly spawned Windows agent's process tree in a kill-on-close job.
 * Returns at once; the helper assigns the tree when it is ready. Null off
 * Windows, for an object that is not a real spawned child, and when the helper
 * is known to be unavailable (it then keeps the previous behaviour).
 */
export function containAgentProcessTree(
  child: ChildProcess,
  spawnWindow: { spawnedAtMs: number; spawnReturnedAtMs: number },
): AgentProcessJob | null {
  if (process.platform !== 'win32') return null;
  const pid = child.pid;
  if (!(child instanceof ChildProcess) || typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
    return null;
  }
  let state: Helper | null;
  try {
    state = currentHelper();
  } catch (error) {
    // Containment is an addition; it must never fail the agent's spawn.
    unavailable = true;
    warnOnce('start', 'could not start the agent job helper; agent process trees are not contained', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
  if (!state) return null;
  if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
  const id = `j${nextJobId++}`;
  let settle!: (outcome: AgentJobOutcome) => void;
  let markContained!: (contained: boolean) => void;
  const job: JobState = {
    id,
    assigned: false,
    markContained: (contained) => markContained(contained),
    contained: new Promise<boolean>((resolve) => { markContained = resolve; }),
    outcome: null,
    settle: (outcome) => settle(outcome),
    settled: new Promise<AgentJobOutcome>((resolve) => {
      settle = (outcome) => {
        if (job.outcome) return;
        job.outcome = outcome;
        markContained(job.assigned);
        resolve(outcome);
      };
    }),
  };
  state.jobs.set(id, job);
  write(state, `assign ${id} ${pid} ${Math.floor(spawnWindow.spawnedAtMs - ROOT_CREATED_NOT_BEFORE_MS)} ${Math.ceil(spawnWindow.spawnReturnedAtMs + ROOT_CREATED_NOT_AFTER_MS)}`);
  const handle: AgentProcessJob = {
    contained: job.contained,
    settled: job.settled,
    close() {
      if (!job.outcome) write(state, `close ${id}`);
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<AgentJobOutcome>((resolve) => {
        timer = setTimeout(() => resolve('not_contained'), CLOSE_CONFIRM_TIMEOUT_MS);
        timer.unref?.();
      });
      return Promise.race([job.settled, timeout]).finally(() => clearTimeout(timer));
    },
  };
  jobsByChild.set(child, handle);
  return handle;
}

/** The job containing `child`'s tree, if `containAgentProcessTree` made one. */
export function agentProcessJobFor(child: unknown): AgentProcessJob | null {
  return child instanceof ChildProcess ? jobsByChild.get(child) ?? null : null;
}

/**
 * Terminate every process in `child`'s job. Null when `child` has no job
 * (POSIX, test doubles, helper unavailable), so callers keep their own path.
 */
export function closeAgentProcessJob(child: unknown): Promise<AgentJobOutcome> | null {
  return agentProcessJobFor(child)?.close() ?? null;
}

/** Test seam: use another helper executable, and forget any helper state. */
export function resetWindowsJobHelperForTests(options: { command?: string | null } = {}): void {
  if (helper) {
    const state = helper;
    helper = null;
    if (state.idleTimer) clearTimeout(state.idleTimer);
    state.process.stdin?.end();
  }
  helperCommandOverride = options.command ?? null;
  unavailable = false;
  crashes = 0;
  warned.clear();
}

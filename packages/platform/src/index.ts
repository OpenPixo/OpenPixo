/**
 * @module @openpixo/platform
 *
 * Root barrel for generic OS/platform primitives. This file adds no behavior —
 * it only re-exports the public surface from the cohesive sibling modules:
 *
 * - `command`    — cross-platform command-invocation construction.
 * - `process`    — process lifecycle, stamps, snapshots, identities, and stop escalation.
 * - `proxy-env`  — system proxy discovery and proxy-aware env merging.
 * - `fs`         — filesystem containment, atomic copy, removal, log tails.
 * - `http`       — HTTP readiness polling.
 * - `toolchain`  — user-level toolchain bin discovery.
 *
 * The set of names exported here is intentionally identical to the pre-split
 * public surface; importers see no change.
 */

export type { CommandInvocation, CommandInvocationRequest } from "./command.js";
export { createCommandInvocation, createPackageManagerInvocation } from "./command.js";
export { forceStopWindowsProcessTree, parseWindowsTreeSnapshot, selectWindowsTreeToStop, type WindowsTreeProcess } from "./process-tree.js";

export type { ResolveSystemProxyEnvAsyncOptions, ResolveSystemProxyEnvOptions, SystemProxyCommandRunner } from "./proxy-env.js";
export {
  mergeProxyAwareEnv,
  parseMacosScutilProxyOutput,
  parseWindowsInternetSettingsProxyOutput,
  resolveSystemProxyEnv,
  resolveSystemProxyEnvAsync,
} from "./proxy-env.js";

export type {
  ProcessIdentity,
  ProcessSnapshot,
  ProcessSnapshotOptions,
  ProcessStampContract,
  ProcessStampField,
  ProcessStampShape,
  SpawnProcessRequest,
  StampedProcessInvocationSnapshot,
  StampedProcessSetInvocationSnapshot,
  StampedProcessMatchCriteria,
  StopProcessesOptions,
  StopProcessesResult,
  TerminateProcessGroupResult,
} from "./process.js";
export {
  collectProcessTreePids,
  captureProcessSnapshot,
  captureProcessSnapshotsByPids,
  captureStampedProcessSnapshot,
  captureStampedProcessSetSnapshot,
  createProcessStampArgs,
  isProcessAlive,
  isProcessGroupAlive,
  listProcessSnapshots,
  matchesProcessStamp,
  matchesStampedProcess,
  processCommandExactlyRunsExecutable,
  readFlagValue,
  readProcessIdentities,
  readProcessStamp,
  readProcessStampFromCommand,
  signalProcesses,
  selectOwnedProcessTree,
  spawnBackgroundProcess,
  spawnLoggedProcess,
  stopProcesses,
  terminateProcessGroup,
  waitForProcessExit,
} from "./process.js";

export type {
  AtomicCopyFileOptions,
  AtomicCopyFileResult,
  RemovePathBestEffortOptions,
  RemovePathBestEffortResult,
} from "./fs.js";
export { atomicCopyFile, pathContains, readLogTail, removePathBestEffort, resolveDocumentsDirectory } from "./fs.js";

export type { HttpWaitOptions } from "./http.js";
export { waitForHttpOk } from "./http.js";

export type { WellKnownUserToolchainOptions } from "./toolchain.js";
export { wellKnownUserToolchainBins, wellKnownUserToolchainBinsAsync } from "./toolchain.js";

/**
 * Keeps the built output of workspace packages current before an app starts.
 *
 * The daemon and web run from source and the desktop is compiled on each start,
 * but all three import the workspace packages through their built `dist`.
 */
import { mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";

import { isProcessAlive } from "@openpixo/platform";

import {
  consumedWorkspacePackages,
  findAllStale,
  type StaleTarget,
  type WorkspaceBuildLevels,
  type WorkspaceBuildTarget,
} from "../../../packages/metatool/src/workspace-builds.js";

export type WorkspaceBuildRequest = {
  /** Builds every target, or rejects. */
  build: (targets: readonly WorkspaceBuildTarget[]) => Promise<void>;
  log: (line: string) => Promise<void>;
  workspaceRoot: string;
};

/** Longer than building every package. After this a start builds without the lock. */
const LOCK_TIMEOUT_MS = 120_000;
const LOCK_POLL_MS = 100;

/**
 * Dates the outputs to the start of their build. A build that leaves a file
 * untouched would otherwise look stale on every start, and an edit made while
 * the build ran would look built.
 */
async function markBuilt({ newestInputMs, target }: StaleTarget, startedAtMs: number): Promise<void> {
  const builtAt = new Date(Math.ceil(Math.max(startedAtMs, newestInputMs)));
  await Promise.all(target.outputs.map(async (output) => {
    await utimes(output, builtAt, builtAt).catch((error: unknown) => {
      throw new Error(`${target.name} was built, but its build did not write ${output}`, { cause: error });
    });
  }));
}

/** One lock per checkout: every namespace started from it shares the same outputs. */
export function workspaceBuildLockPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".tmp", "tools-dev-workspace-builds.lock");
}

async function withBuildLock(lockPath: string, operation: () => Promise<void>): Promise<void> {
  await mkdir(path.dirname(lockPath), { recursive: true });
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let held = false;
  while (!held && Date.now() < deadline) {
    try {
      await writeFile(lockPath, String(process.pid), { flag: "wx" });
      held = true;
    } catch (error) {
      // Windows answers EPERM or EBUSY while the previous holder's delete is still pending.
      if (!["EBUSY", "EEXIST", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      const holder = Number(await readFile(lockPath, "utf8").catch(() => ""));
      if (holder > 0 && !isProcessAlive(holder)) await rm(lockPath, { force: true });
      else await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
    }
  }
  try {
    await operation();
  } finally {
    if (held) await rm(lockPath, { force: true });
  }
}

/** Builds the stale targets, level by level. Takes the lock only when there are any. */
export async function ensureBuilt(levels: WorkspaceBuildLevels, request: WorkspaceBuildRequest): Promise<void> {
  const { build, log, workspaceRoot } = request;
  if ((await findAllStale(levels, workspaceRoot)).flat().length === 0) return;

  await withBuildLock(workspaceBuildLockPath(workspaceRoot), async () => {
    // Another start may have built them while this one waited.
    for (const stale of await findAllStale(levels, workspaceRoot)) {
      if (stale.length === 0) continue;
      for (const { reason, target } of stale) {
        await log(`[tools-dev] building ${target.name} because ${reason} at ${new Date().toISOString()}`);
      }
      const startedAtMs = Date.now();
      await build(stale.map(({ target }) => target));
      await Promise.all(stale.map((entry) => markBuilt(entry, startedAtMs)));
    }
  });
}

/** Brings every package `app` loads from `dist` up to date before it starts. */
export async function ensureWorkspaceBuilds(
  request: WorkspaceBuildRequest & { app: string; development: boolean },
): Promise<void> {
  const levels = await consumedWorkspacePackages(request.workspaceRoot, request.app, { development: request.development });
  await ensureBuilt(levels, request);
}

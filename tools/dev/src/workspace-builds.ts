/**
 * Keeps the built output of workspace packages current before an app starts.
 *
 * The daemon and web run from source and the desktop is compiled on each start,
 * but all three import the workspace packages through their built `dist`. The
 * packages to check come from the package manifests, so a new dependency is
 * covered as soon as an app or a package declares it.
 */
import { lstat, mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";

import { isProcessAlive } from "@openpixo/platform";

export type WorkspaceBuildTarget = {
  name: string;
  /** Files one build writes. The target is current when none is older than its sources. */
  outputs: string[];
  root: string;
};

/** Each level depends only on earlier ones, so its targets can build together. */
export type WorkspaceBuildLevels = WorkspaceBuildTarget[][];

export type WorkspaceBuildRequest = {
  /** Builds every target, or rejects. */
  build: (targets: readonly WorkspaceBuildTarget[]) => Promise<void>;
  log: (line: string) => Promise<void>;
  workspaceRoot: string;
};

type Manifest = {
  dependencies?: Record<string, string>;
  exports?: unknown;
  name?: string;
};

/** Root files a package build does not read. Every other one counts as an input. */
const NON_INPUT_FILES = /^(?:tsconfig\.tests\.json|vitest\..*|.*\.md)$/;
/** Longer than building every package. After this a start builds without the lock. */
const LOCK_TIMEOUT_MS = 120_000;
const LOCK_POLL_MS = 100;

async function readManifest(directory: string): Promise<Manifest> {
  return JSON.parse(await readFile(path.join(directory, "package.json"), "utf8")) as Manifest;
}

async function readPackages(workspaceRoot: string): Promise<Map<string, { manifest: Manifest; root: string }>> {
  const packagesRoot = path.join(workspaceRoot, "packages");
  const entries = await readdir(packagesRoot, { withFileTypes: true });
  const packages = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
    const root = path.join(packagesRoot, entry.name);
    return { manifest: await readManifest(root).catch(() => null), root };
  }));
  return new Map(packages.flatMap(({ manifest, root }) =>
    manifest?.name == null ? [] : [[manifest.name, { manifest, root }] as const]));
}

function workspaceDependencies(manifest: Manifest): string[] {
  return Object.entries(manifest.dependencies ?? {})
    .filter(([, version]) => version.startsWith("workspace:"))
    .map(([name]) => name);
}

/** Built files behind the package's exports, leaving out entries that resolve to source. */
function builtExports(target: unknown, development: boolean): string[] {
  if (typeof target === "string") return target.startsWith("./dist/") ? [target] : [];
  if (typeof target !== "object" || target == null) return [];
  const conditions = target as Record<string, unknown>;
  if (development && conditions.development != null) return builtExports(conditions.development, development);
  return Object.entries(conditions)
    .filter(([condition]) => condition !== "development")
    .flatMap(([, value]) => builtExports(value, development));
}

/** The packages `app` loads from `dist`, directly or through another package. */
export async function consumedWorkspacePackages(
  workspaceRoot: string,
  app: string,
  options: { development: boolean },
): Promise<WorkspaceBuildLevels> {
  const packages = await readPackages(workspaceRoot);
  const depths = new Map<string, number>();
  const visit = (name: string, consumer: string): number => {
    const known = depths.get(name);
    if (known != null) return known;
    const entry = packages.get(name);
    if (entry == null) throw new Error(`${consumer} depends on ${name}, which is not a package under packages/`);
    const depth = Math.max(-1, ...workspaceDependencies(entry.manifest).map((dependency) => visit(dependency, name))) + 1;
    depths.set(name, depth);
    return depth;
  };
  const appManifest = await readManifest(path.join(workspaceRoot, "apps", app));
  for (const name of workspaceDependencies(appManifest)) visit(name, app);

  const levels: WorkspaceBuildLevels = [];
  for (const [name, depth] of depths) {
    const { manifest, root } = packages.get(name)!;
    const outputs = [...new Set(builtExports(manifest.exports, options.development))];
    if (outputs.length === 0) continue;
    (levels[depth] ??= []).push({ name, outputs: outputs.map((output) => path.join(root, output)), root });
  }
  return Array.from(levels, (level) => level ?? []);
}

type FileTime = { mtimeMs: number; path: string };

const newest = (times: readonly (FileTime | null)[]): FileTime | null =>
  times.reduce((latest, time) => (time != null && (latest == null || time.mtimeMs > latest.mtimeMs) ? time : latest), null);

/** Directories count too: deleting a source file changes only its directory. */
async function newestIn(entryPath: string): Promise<FileTime | null> {
  const entry = await lstat(entryPath).catch(() => null);
  if (entry == null) return null;
  const own = { mtimeMs: entry.mtimeMs, path: entryPath };
  if (!entry.isDirectory()) return own;
  const children = await readdir(entryPath).catch(() => []);
  return newest([own, ...await Promise.all(children.map((child) => newestIn(path.join(entryPath, child))))]);
}

async function newestInput(target: WorkspaceBuildTarget): Promise<FileTime | null> {
  const entries = await readdir(target.root, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && !NON_INPUT_FILES.test(entry.name));
  return newest(await Promise.all(["src", ...files.map((entry) => entry.name)].map((name) =>
    newestIn(path.join(target.root, name)))));
}

type StaleTarget = { newestInputMs: number; reason: string; target: WorkspaceBuildTarget };

async function findStale(target: WorkspaceBuildTarget, workspaceRoot: string): Promise<StaleTarget | null> {
  const show = (filePath: string): string => path.relative(workspaceRoot, filePath).replaceAll("\\", "/");
  const [input, outputs] = await Promise.all([
    newestInput(target),
    Promise.all(target.outputs.map(async (output) => ({ output, entry: await lstat(output).catch(() => null) }))),
  ]);
  const newestInputMs = input?.mtimeMs ?? 0;
  for (const { entry, output } of outputs) {
    if (entry == null) return { newestInputMs, reason: `${show(output)} is missing`, target };
    if (input != null && entry.mtimeMs < input.mtimeMs) {
      return { newestInputMs, reason: `${show(input.path)} is newer than ${show(output)}`, target };
    }
  }
  return null;
}

async function findAllStale(levels: WorkspaceBuildLevels, workspaceRoot: string): Promise<StaleTarget[][]> {
  return await Promise.all(levels.map(async (level) =>
    (await Promise.all(level.map((target) => findStale(target, workspaceRoot)))).filter((stale) => stale != null)));
}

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

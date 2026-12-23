/**
 * Finds workspace packages whose built `dist` is older than their sources.
 *
 * Apps import the workspace packages through `dist`. The packages to check come from
 * the package manifests, so a new dependency is covered as soon as an app or a package
 * declares it. tools-dev rebuilds what is stale, test runs stop and name the command.
 */
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";

export type WorkspaceBuildTarget = {
  name: string;
  /** Files one build writes. The target is current when none is older than its sources. */
  outputs: string[];
  root: string;
};

/** Each level depends only on earlier ones, so its targets can build together. */
export type WorkspaceBuildLevels = WorkspaceBuildTarget[][];

type Manifest = {
  dependencies?: Record<string, string>;
  exports?: unknown;
  name?: string;
};

/** Root files a package build does not read. Every other one counts as an input. */
const NON_INPUT_FILES = /^(?:tsconfig\.tests\.json|vitest\..*|.*\.md)$/;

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

export type StaleTarget = { newestInputMs: number; reason: string; target: WorkspaceBuildTarget };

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

export async function findAllStale(levels: WorkspaceBuildLevels, workspaceRoot: string): Promise<StaleTarget[][]> {
  return await Promise.all(levels.map(async (level) =>
    (await Promise.all(level.map((target) => findStale(target, workspaceRoot)))).filter((stale) => stale != null)));
}

/** Fails with the build command when a target is stale. It never builds: a test run must not change what it tests. */
export async function requireCurrentBuilds(levels: WorkspaceBuildLevels, workspaceRoot: string): Promise<void> {
  const stale = (await findAllStale(levels, workspaceRoot)).flat();
  if (stale.length === 0) return;
  const names = stale.map(({ target }) => `--filter ${target.name}`).join(" ");
  const error = new Error([
    "These tests would run against an old build. Update it first:",
    "",
    `  pnpm ${names} build`,
    "",
    ...stale.map(({ reason, target }) => `${target.name}: ${reason}`),
  ].join("\n"));
  // The message says it all, and vitest prints the stack in full.
  error.stack = error.message;
  throw error;
}

/** The same check for every package `app` loads from `dist`. */
export async function requireCurrentWorkspaceBuilds(
  request: { app: string; development: boolean; workspaceRoot: string },
): Promise<void> {
  const { app, development, workspaceRoot } = request;
  await requireCurrentBuilds(await consumedWorkspacePackages(workspaceRoot, app, { development }), workspaceRoot);
}

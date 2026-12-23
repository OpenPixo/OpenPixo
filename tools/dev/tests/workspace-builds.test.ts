import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { WORKSPACE_ROOT } from "../src/config.js";
import { consumedWorkspacePackages, type WorkspaceBuildTarget } from "../../../packages/metatool/src/workspace-builds.js";
import { ensureBuilt, ensureWorkspaceBuilds, workspaceBuildLockPath } from "../src/workspace-builds.js";

let root: string;
const OLD = new Date("2026-01-01T00:00:00Z");
const NEW = new Date("2026-01-02T00:00:00Z");

async function write(relativePath: string, content: string, mtime: Date): Promise<void> {
  const filePath = path.join(root, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
  await utimes(filePath, mtime, mtime);
}

const workspaceDependencies = (names: string[]) =>
  Object.fromEntries(names.map((name) => [`@scope/${name}`, "workspace:*"]));

/** A library whose build output is newer than every source it has. */
async function library(name: string, dependencies: string[] = [], exports?: unknown): Promise<void> {
  const directory = `packages/${name}`;
  await write(`${directory}/package.json`, JSON.stringify({
    name: `@scope/${name}`,
    exports: exports ?? { ".": { types: "./dist/index.d.ts", default: "./dist/index.mjs" } },
    dependencies: workspaceDependencies(dependencies),
  }), OLD);
  await write(`${directory}/tsconfig.json`, "{}", OLD);
  await write(`${directory}/esbuild.config.mjs`, "", OLD);
  await write(`${directory}/src/index.ts`, "", OLD);
  await write(`${directory}/dist/index.mjs`, "", NEW);
  await write(`${directory}/dist/index.d.ts`, "", NEW);
  await utimes(path.join(root, directory, "src"), OLD, OLD);
}

async function app(name: string, dependencies: string[]): Promise<void> {
  await write(`apps/${name}/package.json`, JSON.stringify({
    name: `@scope/${name}`,
    dependencies: workspaceDependencies(dependencies),
  }), OLD);
}

/** Writes what a real build would write, and records each call. */
function recordingBuild(options: { writes?: boolean } = {}) {
  const calls: string[][] = [];
  return {
    calls,
    build: async (targets: readonly WorkspaceBuildTarget[]) => {
      calls.push(targets.map((target) => target.name));
      if (options.writes === false) return;
      for (const target of targets) {
        for (const output of target.outputs) {
          await mkdir(path.dirname(output), { recursive: true });
          await writeFile(output, "built");
        }
      }
    },
  };
}

type Build = ReturnType<typeof recordingBuild>["build"];

const ensure = (build: Build, options: { app?: string; development?: boolean; log?: string[] } = {}) =>
  ensureWorkspaceBuilds({
    app: options.app ?? "desktop",
    build,
    development: options.development ?? true,
    log: async (line) => { options.log?.push(line); },
    workspaceRoot: root,
  });

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "tools-dev-builds-"));
  await library("base");
  await library("middle", ["base"]);
  await library("top", ["middle"]);
  await library("unrelated");
  await app("desktop", ["top"]);
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe("workspace package builds before a start", () => {
  it("builds nothing when every consumed package is up to date", async () => {
    const recorded = recordingBuild();
    await ensure(recorded.build);
    assert.deepEqual(recorded.calls, []);
  });

  it("rebuilds a package the app only reaches through another package", async () => {
    await write("packages/base/src/index.ts", "changed", new Date());
    const recorded = recordingBuild();
    const log: string[] = [];
    await ensure(recorded.build, { log });
    assert.deepEqual(recorded.calls, [["@scope/base"]]);
    assert.match(log.join("\n"), /@scope\/base because packages\/base\/src\/index\.ts is newer than packages\/base\/dist/);

    await ensure(recorded.build);
    assert.equal(recorded.calls.length, 1, "a build that succeeded is not repeated");
  });

  it("builds dependencies before the packages that use them", async () => {
    for (const name of ["top", "base", "middle"]) {
      await rm(path.join(root, "packages", name, "dist"), { recursive: true });
    }
    await write("packages/unrelated/src/index.ts", "changed", new Date());
    const recorded = recordingBuild();
    await ensure(recorded.build);
    assert.deepEqual(recorded.calls, [["@scope/base"], ["@scope/middle"], ["@scope/top"]]);
  });

  it("builds packages that do not depend on each other together", async () => {
    await library("second");
    await app("desktop", ["top", "second"]);
    await rm(path.join(root, "packages/base/dist"), { recursive: true });
    await rm(path.join(root, "packages/second/dist"), { recursive: true });
    const recorded = recordingBuild();
    await ensure(recorded.build);
    assert.deepEqual(recorded.calls, [["@scope/base", "@scope/second"]]);
  });

  for (const input of ["package.json", "tsconfig.json", "esbuild.config.mjs", "src/added/deep.ts"]) {
    it(`treats ${input} as an input of the build`, async () => {
      const content = await readFile(path.join(root, "packages/base", input), "utf8").catch(() => "");
      await write(`packages/base/${input}`, content, new Date());
      const recorded = recordingBuild();
      await ensure(recorded.build);
      assert.deepEqual(recorded.calls, [["@scope/base"]]);
    });
  }

  it("ignores files the build never reads", async () => {
    for (const file of ["tsconfig.tests.json", "vitest.config.ts", "AGENTS.md", "tests/index.test.ts"]) {
      await write(`packages/base/${file}`, "", new Date());
    }
    const recorded = recordingBuild();
    await ensure(recorded.build);
    assert.deepEqual(recorded.calls, []);
  });

  it("notices a deleted source file", async () => {
    await write("packages/base/src/gone.ts", "", OLD);
    await rm(path.join(root, "packages/base/src/gone.ts"));
    const recorded = recordingBuild();
    await ensure(recorded.build);
    assert.deepEqual(recorded.calls, [["@scope/base"]]);
  });

  it("does not rebuild every time when a build leaves its outputs untouched", async () => {
    await write("packages/base/src/index.ts", "comment only", new Date());
    const recorded = recordingBuild({ writes: false });
    await ensure(recorded.build);
    await ensure(recorded.build);
    assert.equal(recorded.calls.length, 1);
  });

  it("still sees an edit made while the package was building", async () => {
    await write("packages/base/src/index.ts", "first edit", new Date());
    const recorded = recordingBuild();
    await ensure(async (targets) => {
      await write("packages/base/src/index.ts", "second edit", new Date(Date.now() + 50));
      await new Promise((resolve) => setTimeout(resolve, 100));
      await recorded.build(targets);
    });
    await ensure(recorded.build);
    assert.equal(recorded.calls.length, 2);
  });

  it("skips a package that development reads from source, and builds it for a production start", async () => {
    await library("ui", [], {
      ".": { types: "./dist/index.d.ts", development: "./src/index.ts", default: "./dist/index.mjs" },
      "./styles.css": "./src/styles.css",
    });
    await app("web", ["ui"]);
    await rm(path.join(root, "packages/ui/dist"), { recursive: true });
    const recorded = recordingBuild();
    await ensure(recorded.build, { app: "web" });
    assert.deepEqual(recorded.calls, []);
    await ensure(recorded.build, { app: "web", development: false });
    assert.deepEqual(recorded.calls, [["@scope/ui"]]);
  });

  it("fails when a package exports a file its build does not write", async () => {
    await library("base", [], { ".": "./dist/index.mjs", "./extra": "./dist/extra.mjs" });
    await assert.rejects(ensure(recordingBuild({ writes: false }).build), /@scope\/base.*extra\.mjs/);
  });

  it("fails on a workspace dependency it cannot find instead of skipping it", async () => {
    await app("desktop", ["top", "missing"]);
    await assert.rejects(ensure(recordingBuild().build), /@scope\/missing/);
  });

  it("builds a stale package once when two starts run at the same time", async () => {
    await write("packages/base/src/index.ts", "changed", new Date());
    const recorded = recordingBuild();
    const slowBuild: Build = async (targets) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await recorded.build(targets);
    };
    await Promise.all([ensure(slowBuild), ensure(slowBuild)]);
    assert.deepEqual(recorded.calls, [["@scope/base"]]);
    await assert.rejects(access(workspaceBuildLockPath(root)), "the lock is released");
  });

  it("releases the lock when a build fails", async () => {
    await write("packages/base/src/index.ts", "changed", new Date());
    await assert.rejects(ensure(async () => { throw new Error("type error"); }), /type error/);
    const recorded = recordingBuild();
    await ensure(recorded.build);
    assert.deepEqual(recorded.calls, [["@scope/base"]], "a failed build is tried again");
  });

  it("takes over the lock of a start that died while building", async () => {
    await write("packages/base/src/index.ts", "changed", new Date());
    await mkdir(path.dirname(workspaceBuildLockPath(root)), { recursive: true });
    await writeFile(workspaceBuildLockPath(root), "2147483646");
    const recorded = recordingBuild();
    await ensure(recorded.build);
    assert.deepEqual(recorded.calls, [["@scope/base"]]);
  });
});

describe("ensureBuilt", () => {
  it("applies the same check to one app output", async () => {
    await write("apps/daemon/package.json", "{}", OLD);
    await write("apps/daemon/src/cli.ts", "", OLD);
    const target: WorkspaceBuildTarget = {
      name: "@scope/daemon",
      outputs: [path.join(root, "apps/daemon/dist/cli.js")],
      root: path.join(root, "apps/daemon"),
    };
    const recorded = recordingBuild();
    const request = { build: recorded.build, log: async () => {}, workspaceRoot: root };
    await ensureBuilt([[target]], request);
    await ensureBuilt([[target]], request);
    assert.deepEqual(recorded.calls, [["@scope/daemon"]]);
  });
});

describe("this repository", () => {
  for (const appName of ["daemon", "web", "desktop"]) {
    it(`covers every workspace package ${appName} names, dependencies first`, async () => {
      const levels = await consumedWorkspacePackages(WORKSPACE_ROOT, appName, { development: false });
      const covered = new Set(levels.flat().map((target) => target.name));
      const workspaceDependenciesOf = async (directory: string): Promise<string[]> => {
        const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8")) as {
          dependencies?: Record<string, string>;
        };
        return Object.entries(manifest.dependencies ?? {})
          .filter(([, version]) => version.startsWith("workspace:"))
          .map(([name]) => name);
      };

      const direct = await workspaceDependenciesOf(path.join(WORKSPACE_ROOT, "apps", appName));
      assert.ok(direct.length > 0);
      for (const name of direct) assert.ok(covered.has(name), `${name} is not covered`);

      const built = new Set<string>();
      for (const level of levels) {
        for (const target of level) {
          for (const name of await workspaceDependenciesOf(target.root)) {
            assert.ok(built.has(name), `${name} must be built before ${target.name}`);
          }
        }
        for (const target of level) built.add(target.name);
      }
    });
  }
});

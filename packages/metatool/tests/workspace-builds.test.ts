import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "vitest";

import { requireCurrentWorkspaceBuilds } from "../src/workspace-builds.ts";

// Which files count and in what order packages build is covered in tools/dev/tests/workspace-builds.test.ts.
const OLD = new Date("2026-01-01T00:00:00Z");
const NEW = new Date("2026-01-02T00:00:00Z");
let root: string;

function write(file: string, content: string, mtime: Date): void {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
  utimesSync(target, mtime, mtime);
}

function library(name: string, dependencies: Record<string, string> = {}): void {
  write(`packages/${name}/package.json`,
    JSON.stringify({ name: `@scope/${name}`, exports: "./dist/index.mjs", dependencies }), OLD);
  write(`packages/${name}/src/index.ts`, "", OLD);
  utimesSync(path.join(root, "packages", name, "src"), OLD, OLD);
  write(`packages/${name}/dist/index.mjs`, "", NEW);
}

const check = () => requireCurrentWorkspaceBuilds({ app: "web", development: false, workspaceRoot: root });

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "openpixo-workspace-builds-"));
  library("wire");
  library("contracts", { "@scope/wire": "workspace:*" });
  write("apps/web/package.json", JSON.stringify({ dependencies: { "@scope/contracts": "workspace:*" } }), OLD);
});
afterEach(() => rmSync(root, { force: true, recursive: true }));

test("passes when every package was built after its last change", async () => {
  await check();
});

test("names every stale package, why it is stale and one command that builds them", async () => {
  write("packages/wire/src/index.ts", "", new Date("2026-01-03T00:00:00Z"));
  rmSync(path.join(root, "packages/contracts/dist"), { recursive: true });
  await assert.rejects(check, (error: Error) => {
    assert.deepEqual(error.message.split("\n").filter(Boolean), [
      "These tests would run against an old build. Update it first:",
      "  pnpm --filter @scope/wire --filter @scope/contracts build",
      "@scope/wire: packages/wire/src/index.ts is newer than packages/wire/dist/index.mjs",
      "@scope/contracts: packages/contracts/dist/index.mjs is missing",
    ]);
    return true;
  });
});

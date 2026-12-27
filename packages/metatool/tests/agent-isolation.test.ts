import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "vitest";

import { isolateFromAgents, reachesAgentOrProvider } from "../src/agent-isolation.ts";

const windows = process.platform === "win32";
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "openpixo-agent-isolation-"));
});
afterEach(() => rmSync(root, { force: true, recursive: true }));

/** A folder of programs that print their own name. */
function folder(name: string, programs: string[]): string {
  const directory = path.join(root, name);
  mkdirSync(directory);
  for (const program of programs) {
    writeFileSync(path.join(directory, windows ? `${program}.cmd` : program),
      windows ? `@echo ${program}\r\n` : `#!/bin/sh\necho ${program}\n`, { mode: 0o755 });
  }
  return directory;
}

function isolated(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv & { PATH: string; PIXO_AGENT_HOME: string } {
  isolateFromAgents(env, path.join(root, "scratch"));
  return env as NodeJS.ProcessEnv & { PATH: string; PIXO_AGENT_HOME: string };
}

const programsOn = (searchPath: string) => searchPath.split(path.delimiter)
  .flatMap((directory) => readdirSync(directory)).map((file) => file.replace(/\.cmd$/u, "")).sort();

test("keeps the tools that share a folder with an agent, and they still run", () => {
  const env = isolated({ PATH: folder("npm-global", ["codex", "claude", "openclaude", "opencode", "opencode-cli", "agy", "some-tool"]) });
  assert.deepEqual(programsOn(env.PATH), ["some-tool"]);
  const tool = path.join(env.PATH, windows ? "some-tool.cmd" : "some-tool");
  assert.equal(execFileSync(tool, { encoding: "utf8", shell: windows }).trim(), "some-tool");
});

test("leaves folders without an agent alone, in their order", () => {
  const first = folder("first", ["git"]);
  const second = folder("second", ["node", "claude-notes"]);
  assert.equal(isolated({ PATH: [first, second].join(path.delimiter) }).PATH, [first, second].join(path.delimiter));
});

test("drops entries that are missing or depend on the current folder", () => {
  const tools = folder("tools", ["git"]);
  const searchPath = [path.join(root, "missing"), ".", "", tools, tools].join(path.delimiter);
  assert.equal(isolated({ PATH: searchPath }).PATH, tools);
});

test("replaces a Path variable instead of adding a second one", () => {
  const env = isolated({ Path: folder("tools", ["git", "codex"]) });
  assert.deepEqual(Object.keys(env).filter((name) => name.toUpperCase() === "PATH"), ["PATH"]);
  assert.deepEqual(programsOn(env.PATH), ["git"]);
});

test("points the home folder search at an empty folder", () => {
  const env = isolated({ PATH: "", PIXO_AGENT_HOME: folder("home", ["codex"]) });
  assert.ok(existsSync(env.PIXO_AGENT_HOME));
  assert.deepEqual(readdirSync(env.PIXO_AGENT_HOME), []);
});

test("points Codex at an empty settings folder instead of the user's own", () => {
  const own = folder("own-codex", ["codex"]);
  const env = isolated({ PATH: "", CODEX_HOME: own });
  assert.ok(env.CODEX_HOME && env.CODEX_HOME !== own);
  assert.deepEqual(readdirSync(env.CODEX_HOME), []);
});

test("removes agent settings and provider keys, and nothing else", () => {
  const kept = { PIXO_DATA_DIR: "data", PIXO_NODE_BIN: "node", GH_TOKEN: "token", KEYBOARD: "us" };
  const env = isolated({
    ...kept, CODEX_BIN: "x", CLAUDE_BIN: "x", OPENCODE_BIN: "x", AGY_BIN: "x", PIXO_RESOURCE_ROOT: "x",
    FAL_KEY: "x", PIXO_FAL_KEY: "x", OPENAI_API_KEY: "x", ANTHROPIC_AUTH_TOKEN: "x", ANTHROPIC_BASE_URL: "x", CLAUDE_CODE_OAUTH_TOKEN: "x",
  });
  assert.deepEqual(Object.keys(env).sort(), [...Object.keys(kept), "CODEX_HOME", "PATH", "PIXO_AGENT_HOME"].sort());
  assert.ok(reachesAgentOrProvider("fal_key"));
});

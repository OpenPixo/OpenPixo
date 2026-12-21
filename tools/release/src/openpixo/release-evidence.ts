import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReleaseMetadata } from "./metadata.ts";


const repo = "OpenPixo/OpenPixo";
export const releaseJobs = [
  "Static gate", "Preflight", "Workspace unit tests", "Windows tools-pack payload tests",
  ...[1, 2, 3, 4].map(n => `Daemon tests (${n}/4)`),
  "Web workspace tests (1/2)", "Web workspace tests (2/2)", "E2E Vitest",
  "[build] packages/platform", "[test] packages/platform",
  "UI P0 (entry-settings)", "UI P0 (project-workspace)", "UI P0 (project-workspace-editor)",
  "UI P0 (project-runtime)", "UI P0 (workspace-restoration)",
  "Playwright visual (entry-navigation)", "Playwright visual (settings-workspace)",
  "Validate workspace",
];
export const acceptance = ["clean-install", "upgrade", "recovery", "uninstall", "preview-isolation",
  "plan-to-export", "authority", "packaged-smoke"];
// A release verified on the maintainer's machine instead of CI (schema 2) names each check and the
// exact command that ran on the clean checkout, so anyone can rerun it on the tagged commit.
export const localChecks = ["guard", "typecheck", "tests", "packaged-smoke"];

export type ReleaseProof = { kind: "ci"; run: number } | { kind: "local" };

type Run = { id: number; head_sha: string; path: string; event: string; conclusion: string;
  run_attempt: number; head_repository: { full_name: string } };
type Job = { name: string; conclusion: string; head_sha: string; run_id: number };
type Tag = { object: { type: string; sha: string }; message: string };

function refuse(reason: string): never {
  throw new Error("Missing or invalid release evidence: " + reason);
}

export function verifyRun(run: Run, jobs: Job[], commit: string, runId: number) {
  if (run.id !== runId || run.head_sha !== commit || run.path !== ".github/workflows/ci.yml" ||
      run.event !== "workflow_dispatch" || run.conclusion !== "success" ||
      run.head_repository?.full_name !== repo || run.run_attempt !== 1) refuse("expected a fresh full CI run for this commit");
  for (const name of releaseJobs) {
    const matches = jobs.filter(job => job.name === name);
    if (matches.length !== 1 || matches[0].conclusion !== "success" ||
        matches[0].head_sha !== commit || matches[0].run_id !== runId) refuse("required job " + name);
  }
}

export function verifyTag(tag: Tag, commit: string, metadata: ReleaseMetadata, metadataDigest: string): ReleaseProof {
  if (tag.object?.type !== "commit" || tag.object.sha !== commit) refuse("tag does not identify HEAD");
  const proof = JSON.parse(tag.message);
  if ((proof?.schema !== 1 && proof?.schema !== 2) || proof.commit !== commit || proof.version !== metadata.releaseVersion ||
      proof.channel !== metadata.channel || proof.metadataSha256 !== metadataDigest || proof.clean !== true) refuse("tested candidate mismatch");
  let result: ReleaseProof;
  if (proof.schema === 1) {
    if (!Number.isSafeInteger(proof.ciRun) || proof.ciRun <= 0) refuse("tested candidate mismatch");
    result = { kind: "ci", run: proof.ciRun };
  } else {
    if (proof.ciRun !== undefined) refuse("a local record names no CI run");
    for (const name of localChecks) {
      const check = proof.local?.[name];
      if (typeof check?.command !== "string" || !check.command.trim() || check.result !== "passed") refuse("missing local check " + name);
    }
    result = { kind: "local" };
  }
  for (const artifact of Object.values(metadata.platforms.win.artifacts)) {
    if (proof.artifacts?.[artifact.name] !== artifact.sha256) refuse("untested artifact " + artifact.name);
  }
  if (!metadata.platforms.win.artifacts.payload) refuse("missing update payload");
  // Manual signoffs are optional. If supplied, the full checklist must be accurate.
  // Never infer manual test results from a successful automated run.
  if (proof.checks !== undefined) {
    for (const check of acceptance) {
      if (proof.checks?.[check] !== "passed") refuse("missing acceptance " + check);
    }
  }
  return result;
}

// Verify independently against the public repository. A local JSON file or a
// tag on another remote cannot authorize the publishing command.
export async function requireReleaseEvidence(metadata: ReleaseMetadata, bytes: Buffer): Promise<void> {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8", timeout: 15000 }).trim();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", timeout: 15000 }).trim();
  const read = async (suffix: string) => {
    const response = await fetch("https://api.github.com/repos/" + repo + suffix, {
      redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { Accept: "application/vnd.github+json", "User-Agent": "OpenPixo-release" },
    });
    if (!response.ok) refuse("GitHub verification returned " + response.status);
    return response.json();
  };
  if (git("status", "--porcelain=v1", "--untracked-files=all")) refuse("dirty checkout");
  for (const app of ["", "apps/desktop", "apps/packaged"]) {
    if (JSON.parse(readFileSync(join(root, app, "package.json"), "utf8")).version !== metadata.releaseVersion) {
      refuse("version mismatch");
    }
  }
  const commit = git("rev-parse", "HEAD");
  const ref = await read("/git/ref/tags/v" + metadata.releaseVersion) as Pick<Tag, "object">;
  if (ref.object?.type !== "tag" || !/^[a-f0-9]{40}$/.test(ref.object.sha)) refuse("expected annotated release tag");
  const tag = await read("/git/tags/" + ref.object.sha) as Tag;
  const proof = verifyTag(tag, commit, metadata, createHash("sha256").update(bytes).digest("hex"));
  if (proof.kind === "ci") {
    const base = "/actions/runs/" + proof.run;
    const run = await read(base) as Run;
    const result = await read(base + "/jobs?per_page=100") as { jobs: Job[] };
    verifyRun(run, result.jobs, commit, proof.run);
  }
  if (git("rev-parse", "HEAD") !== commit || git("status", "--porcelain=v1", "--untracked-files=all")) {
    refuse("checkout changed during verification");
  }
}

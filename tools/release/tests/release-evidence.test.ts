import { describe, expect, it } from "vitest";
import { acceptance, localChecks, releaseJobs, verifyRun, verifyTag } from "../src/openpixo/release-evidence.ts";
import type { ReleaseMetadata } from "../src/openpixo/metadata.ts";

const commit = "a".repeat(40);
const run = { id: 31, head_sha: commit, path: ".github/workflows/ci.yml", event: "workflow_dispatch",
  conclusion: "success", run_attempt: 1, head_repository: { full_name: "OpenPixo/OpenPixo" } };
// The REST API returns the displayed matrix job names, including the UI prefix.
// Keep this example independent from the list we use to authorize a release.
const jobs = [
  "Resolve runner profiles", "Plan validation workloads", "Static gate", "Preflight",
  "Workspace unit tests", "Windows tools-pack payload tests",
  "[build] packages/platform", "[test] packages/platform", "E2E Vitest",
  "Web workspace tests (1/2)", "Web workspace tests (2/2)",
  "Daemon tests (1/4)", "Daemon tests (2/4)", "Daemon tests (3/4)", "Daemon tests (4/4)",
  "UI P0 (entry-settings)", "UI P0 (project-workspace)", "UI P0 (project-workspace-editor)",
  "UI P0 (project-runtime)", "UI P0 (workspace-restoration)",
  "Playwright visual (entry-navigation)", "Playwright visual (settings-workspace)",
  "Validate workspace",
].map(name => ({ name, conclusion: "success", head_sha: commit, run_id: 31 }));
const artifacts = { installer: { name: "setup.exe", sha256: "1".repeat(64) }, payload: { name: "payload.7z", sha256: "2".repeat(64) } };
const metadata = { releaseVersion: "1.1.0", channel: "stable", platforms: { win: { artifacts } } } as ReleaseMetadata;
const record = { schema: 1, commit, version: "1.1.0", channel: "stable", clean: true, ciRun: 31,
  metadataSha256: "3".repeat(64), checks: Object.fromEntries(acceptance.map(name => [name, "passed"])),
  artifacts: Object.fromEntries(Object.values(artifacts).map(a => [a.name, a.sha256])) };
function tag(patch: object = {}, sha = commit) {
  return { object: { type: "commit", sha }, message: JSON.stringify({ ...record, ...patch }) };
}

describe("public release evidence", () => {
  it("requires a complete first-attempt workflow on exactly the tested commit", () => {
    expect(() => verifyRun(run, jobs, commit, 31)).not.toThrow();
    for (const patch of [{ id: 32 }, { head_sha: "other" }, { path: "other" }, { event: "push" },
      { conclusion: "failure" }, { run_attempt: 2 }, { head_repository: { full_name: "other" } }]) {
      expect(() => verifyRun({ ...run, ...patch }, jobs, commit, 31)).toThrow(/evidence/);
    }
    for (const name of releaseJobs) {
      expect(() => verifyRun(run, jobs.filter(j => j.name !== name), commit, 31)).toThrow(/required job/);
      expect(() => verifyRun(run, jobs.map(j => j.name === name ? { ...j, conclusion: "skipped" } : j), commit, 31)).toThrow(/required job/);
    }
  });
  it("accepts CI and exact artifact evidence without claiming manual acceptance", () => {
    const candidate = tag({ checks: undefined });
    expect(JSON.parse(candidate.message)).not.toHaveProperty("checks");
    expect(verifyTag(candidate, commit, metadata, record.metadataSha256)).toEqual({ kind: "ci", run: 31 });
  });
  it("rejects changed binaries, mismatched source, dirty builds and incomplete attached checklists", () => {
    const check = (candidate: ReturnType<typeof tag>) => verifyTag(candidate, commit, metadata, record.metadataSha256);
    expect(check(tag())).toEqual({ kind: "ci", run: 31 });
    expect(() => check(tag({}, "other"))).toThrow(/HEAD/);
    for (const patch of [{ clean: false }, { version: "1.0.18" }, { commit: "other" }, { channel: "beta" },
      { artifacts: { ...record.artifacts, "payload.7z": "other" } }, { metadataSha256: "other" }, { ciRun: null },
      { artifacts: {} }, { checks: {} }, { checks: null },
      ...acceptance.map(key => ({ checks: { ...record.checks, [key]: "skipped" } }))]) {
      expect(() => check(tag(patch))).toThrow(/evidence/);
    }
  });
  it("accepts a local record that names every check and its command, with no CI run", () => {
    const local = Object.fromEntries(localChecks.map(name => [name, { command: "pnpm " + name, result: "passed" }]));
    const localTag = (patch: object = {}) => tag({ schema: 2, ciRun: undefined, checks: undefined, local, ...patch });
    const check = (candidate: ReturnType<typeof tag>) => verifyTag(candidate, commit, metadata, record.metadataSha256);
    expect(check(localTag())).toEqual({ kind: "local" });
    for (const patch of [{ ciRun: 31 }, { local: undefined }, { local: {} }, { clean: false }, { commit: "other" },
      { artifacts: { ...record.artifacts, "setup.exe": "other" } }, { metadataSha256: "other" }, { schema: 3 },
      ...localChecks.flatMap(name => [
        { local: { ...local, [name]: undefined } },
        { local: { ...local, [name]: { command: "pnpm " + name, result: "skipped" } } },
        { local: { ...local, [name]: { command: " ", result: "passed" } } },
      ])]) {
      expect(() => check(localTag(patch))).toThrow(/evidence/);
    }
    // Manual acceptance stays separate: a local record may attach it only complete.
    expect(() => check(localTag({ checks: {} }))).toThrow(/acceptance/);
  });
});

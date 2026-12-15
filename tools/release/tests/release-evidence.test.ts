import { describe, expect, it } from "vitest";
import { acceptance, releaseJobs, verifyRun, verifyTag } from "../src/openpixo/release-evidence.ts";
import type { ReleaseMetadata } from "../src/openpixo/metadata.ts";

const commit = "a".repeat(40);
const run = { id: 31, head_sha: commit, path: ".github/workflows/ci.yml", event: "workflow_dispatch",
  conclusion: "success", run_attempt: 1, head_repository: { full_name: "OpenPixo/OpenPixo" } };
const jobs = releaseJobs.map(name => ({ name, conclusion: "success", head_sha: commit, run_id: 31 }));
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
  it("rejects changed binaries, mismatched source, dirty builds and missing packaged checks", () => {
    const check = (candidate: ReturnType<typeof tag>) => verifyTag(candidate, commit, metadata, record.metadataSha256);
    expect(check(tag())).toBe(31);
    expect(() => check(tag({}, "other"))).toThrow(/HEAD/);
    for (const patch of [{ clean: false }, { version: "1.0.18" }, { commit: "other" }, { channel: "beta" },
      { artifacts: { ...record.artifacts, "payload.7z": "other" } }, { metadataSha256: "other" }, { ciRun: null },
      ...acceptance.map(key => ({ checks: { ...record.checks, [key]: "skipped" } }))]) {
      expect(() => check(tag(patch))).toThrow(/evidence/);
    }
  });
});

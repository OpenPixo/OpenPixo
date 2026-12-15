import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { uiP0CiMatrix, visualCiMatrix } from "../../lib/playwright/suites.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const python = process.platform === "win32" ? "python" : "python3";
const script = path.join(repoRoot, ".github/scripts/scopes.py");

type Plan = {
  scopes: Record<string, boolean | string>;
  enabled: Record<string, boolean>;
  matrices: { ui_p0: unknown[]; visual: unknown[] };
  trace: {
    escalations: unknown[];
    ruleHits: Record<string, number>;
    uiP0Shadow: { mode: string; matrix: Array<{ name: string }> };
  };
};

function plan(context: "pr" | "merge-queue" | "full", files: string[] = []): Plan {
  return JSON.parse(execFileSync(python, [script, "plan", "--context", context, "--files", ...files], {
    cwd: repoRoot,
    encoding: "utf8",
  })) as Plan;
}

describe("workflow scope planner", () => {
  test("selects existing workloads only for explicitly scoped manual runs", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-selection-"));
    try {
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      writeFileSync(eventPath, JSON.stringify({ inputs: { ci_mode: "full" } }));
      const env = { ...process.env, GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_EVENT_PATH: eventPath, GITHUB_REPOSITORY: "example/repo",
        CI_WORKLOADS: "platform_build,platform_tests" };
      execFileSync(python, [script, "github-output", "--output", planPath], { cwd: repoRoot, env });
      const result = JSON.parse(readFileSync(planPath, "utf8"));
      expect(Object.entries(result.enabled).filter(([, enabled]) => enabled).map(([id]) => id).sort())
        .toEqual(["platform_build", "platform_tests"]);
      expect(result.source).toBe("workflow_dispatch:selected");
      const invalid = spawnSync(python, [script, "github-output"], {
        cwd: repoRoot, env: { ...env, CI_WORKLOADS: "typo" }, encoding: "utf8",
      });
      expect(invalid.status).toBe(2);
      expect(invalid.stderr).toContain("unknown workload");
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  test("keeps aggregate manual selections compatible with shard-level workload identities", () => {
    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-selection-alias-"));
    try {
      const eventPath = path.join(temporaryRoot, "event.json");
      const planPath = path.join(temporaryRoot, "plan.json");
      writeFileSync(eventPath, JSON.stringify({ inputs: { ci_mode: "full" } }));
      const env = { ...process.env, GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_EVENT_PATH: eventPath, GITHUB_REPOSITORY: "example/repo",
        CI_WORKLOADS: "daemon_unit_tests,ui_p0,web_workspace_tests" };
      execFileSync(python, [script, "github-output", "--output", planPath], { cwd: repoRoot, env });
      const result = JSON.parse(readFileSync(planPath, "utf8"));
      expect(Object.entries(result.enabled).filter(([, enabled]) => enabled).map(([id]) => id).sort())
        .toEqual([
          "daemon_unit_1", "daemon_unit_2", "daemon_unit_3", "daemon_unit_4",
          "ui_p0_entry_settings", "ui_p0_project_runtime",
          "ui_p0_project_workspace", "ui_p0_project_workspace_editor", "ui_p0_workspace_restoration",
          "web_workspace_1", "web_workspace_2",
        ]);
      expect(result.selection).toEqual(["daemon_unit_tests", "ui_p0", "web_workspace_tests"]);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });
  test("keeps the JSON matrices aligned with the business-owned suite topology", () => {
    expect(plan("full").matrices).toEqual({ ui_p0: uiP0CiMatrix, visual: visualCiMatrix });
  });

  test("owns configuration validation without a downstream guard registry", () => {
    expect(execFileSync(python, [script, "validate"], { cwd: repoRoot, encoding: "utf8" }))
      .toContain("scope configuration is valid");

    const temporaryRoot = mkdtempSync(path.join(tmpdir(), "scope-contract-"));
    try {
      const config = JSON.parse(readFileSync(path.join(repoRoot, ".github/config/scopes.json"), "utf8")) as {
        matrices: { ui_p0: Array<{ name: string; shard: string }> };
      };
      config.matrices.ui_p0.push({ ...config.matrices.ui_p0[0]! });
      const configPath = path.join(temporaryRoot, "scopes.json");
      writeFileSync(configPath, JSON.stringify(config));
      const failed = spawnSync(python, [script, "--config", configPath, "validate"], {
        cwd: repoRoot,
        encoding: "utf8",
      });
      expect(failed.status).toBe(2);
      expect(failed.stderr).toContain("scopes.matrices.ui_p0 contains duplicate names");
    } finally {
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  });

  test.each(["plugins/widget/plugin.json", "game-templates/runner/files/AGENTS.md", "game-sdk/runtime.js"])(
    "[P1] routes shipped game content through runtime, packaging and integration coverage for %s", (file) => {
      expect(plan("pr", [file])).toMatchObject({
        scopes: { daemon_tests_required: true, web_tests_required: true, tools_pack_tests_required: true },
        enabled: { workspace_unit_tests: true, e2e_vitest: true, windows_tools_pack_payload_tests: true, ui_p0_entry_settings: true },
      });
    },
  );

  test.each(["apps/closure/src/index.ts", "packages/standalone/src/index.ts", "shells/terminal/src/index.ts"])(
    "[P1] includes workspace unit tests for %s", (file) => {
      expect(plan("merge-queue", [file]).enabled.workspace_unit_tests).toBe(true);
    },
  );

  test.each(["apps/daemon/src/game/export-playable.ts", "apps/daemon/src/projects.ts", "apps/packaged/src/index.ts", "apps/desktop/src/main.ts"])(
    "[P1] includes Windows runtime checks for %s", (file) => {
      expect(plan("pr", [file]).enabled.windows_tools_pack_payload_tests).toBe(true);
    },
  );

  test("[P1] replays the runtime corpus when recordings or goldens change", () => {
    expect(plan("pr", ["mocks/manifest.json"]).enabled.daemon_unit_1).toBe(true);
  });

  test("routes representative PR changes without importing the workspace", () => {
    expect(plan("pr", ["apps/web/src/App.tsx"])).toMatchObject({
      scopes: { web_tests_required: true, ui_p0_validation_required: true, visual_validation_required: true },
      enabled: { web_workspace_1: true, web_workspace_2: true, e2e_vitest: true, ui_p0_entry_settings: true, playwright_visual: true },
    });
    expect(plan("pr", ["apps/desktop/src/main.ts"])).toMatchObject({
      scopes: { tools_dev_tests_required: true, tools_pack_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true, ui_p0_entry_settings: false, playwright_critical: false },
    });
    expect(plan("pr", ["tools/pack/src/win/payload.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true, ui_p0_entry_settings: false, playwright_critical: false },
    });
    expect(plan("pr", ["tools/pack/src/launcher/layout.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
    });
    expect(plan("pr", ["tools/pack/src/mac/payload.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: false },
      enabled: { windows_tools_pack_payload_tests: false },
    });
    expect(plan("pr", ["tools/pack/src/future-root-helper.ts"])).toMatchObject({
      scopes: { tools_pack_tests_required: true, windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
      trace: { ruleHits: { "tools-pack-root-source-fallback": 1 } },
    });
    expect(plan("pr", ["packages/launcher-proto/src/index.ts"])).toMatchObject({
      scopes: { windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
    });
    expect(plan("pr", ["pnpm-lock.yaml"])).toMatchObject({
      scopes: { windows_tools_pack_payload_tests_required: true },
      enabled: { windows_tools_pack_payload_tests: true },
    });
    expect(plan("pr", ["docs/architecture.md"])).toMatchObject({
      scopes: { workspace_validation_required: false },
      enabled: { preflight: true, workspace_unit_tests: true, ui_p0_entry_settings: false },
    });
  });

  test("runs planner contract tests for CI control-plane changes", () => {
    const controlPlaneFiles = [
      ".github/config/scopes.json",
      ".github/config/convergence.json",
      ".github/config/runners.json",
      ".github/scripts/scopes.py",
      ".github/scripts/convergence.py",
      ".github/scripts/runners.py",
      ".github/scripts/handoff.py",
      ".github/scripts/template.py",
      ".github/templates/merge-queue/ci-failure.md",
      ".github/scripts/lib/config.py",
      ".github/scripts/lib/github.py",
      ".github/scripts/lib/r2.py",
      ".github/workflows/convergence.atom.yml",
    ];
    for (const file of controlPlaneFiles) {
      expect(plan("pr", [file]), file).toMatchObject({
        scopes: { web_tests_required: true, workspace_validation_required: true },
        enabled: { e2e_vitest: true, workspace_unit_tests: true },
        trace: { escalations: [] },
      });
    }
  });

  test("keeps Terminal packaging scripts on the independent release validation line", () => {
    for (const file of [
      ".github/scripts/pack.py",
      ".github/scripts/release.py",
    ]) {
      const prPlan = plan("pr", [file]);
      expect(prPlan, file).toMatchObject({
        scopes: { workspace_validation_required: false },
        enabled: { workspace_unit_tests: true },
        trace: { escalations: [] },
      });
      expect(prPlan.enabled, file).not.toHaveProperty("terminal_scene");

      expect(plan("merge-queue", [file]), file).toMatchObject({
        scopes: { workspace_validation_required: false },
        enabled: { workspace_unit_tests: false },
        trace: { escalations: [] },
      });
    }
  });

  test("directly owns promoted merge-queue routing", () => {
    expect(plan("merge-queue", ["docs/architecture.md"])).toMatchObject({
      enabled: { preflight: true, workspace_unit_tests: false, e2e_vitest: false },
      trace: { escalations: [] },
    });
    expect(plan("merge-queue", ["apps/daemon/src/server.ts"])).toMatchObject({
      enabled: {
        daemon_unit_1: true, daemon_unit_2: true, daemon_unit_3: true, daemon_unit_4: true,
        e2e_vitest: true, ui_p0_entry_settings: true, web_workspace_1: false, web_workspace_2: false,
      },
      trace: { escalations: [] },
    });
    expect(plan("merge-queue", ["apps/desktop/src/main.ts"])).toMatchObject({
      enabled: { windows_tools_pack_payload_tests: true, workspace_unit_tests: true, e2e_vitest: false },
      trace: { escalations: [] },
    });
    expect(plan("merge-queue", ["tools/pack/src/win/custom-installer.ts"])).toMatchObject({
      enabled: { windows_tools_pack_payload_tests: true, workspace_unit_tests: true, e2e_vitest: false },
      trace: { escalations: [] },
    });
    const medium = plan("merge-queue", ["apps/web/src/App.tsx"]);
    expect(medium.trace.escalations).toHaveLength(1);
    expect(Object.values(medium.scopes).filter((value) => typeof value === "boolean")).not.toContain(false);

    const unknown = plan("merge-queue", ["some-new-root/file.ts"]);
    expect(unknown).toMatchObject({ enabled: { windows_tools_pack_payload_tests: true } });
    expect(unknown.trace.escalations).toHaveLength(1);
  });

  test("keeps the Windows payload workload in forced-full plans", () => {
    expect(plan("full")).toMatchObject({ enabled: { windows_tools_pack_payload_tests: true } });
  });

  test("preserves the retained runtime-definition shadow candidate", () => {
    const candidate = plan("pr", ["apps/daemon/src/runtimes/defs/codex.ts"]);
    expect(candidate.trace.uiP0Shadow.mode).toBe("candidate");
    expect(candidate.trace.uiP0Shadow.matrix.map((entry) => entry.name)).toEqual([
      "entry-settings", "project-workspace", "project-runtime",
    ]);
    expect(plan("pr", ["apps/daemon/src/server.ts"]).trace.uiP0Shadow.mode).toBe("full-fallback");
  });

  test("[P1] every test-bearing workspace has a Linux validation command", () => {
    const workflow = readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8").replace(/\r\n/g, "\n");
    const linux = workflow.slice(0, workflow.indexOf("  windows_tools_pack_payload_tests:")) +
      workflow.slice(workflow.indexOf("  web_workspace_tests:"));
    const packages = ["apps", "packages", "shells", "tools"].flatMap((group) =>
      readdirSync(path.join(repoRoot, group), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(repoRoot, group, entry.name, "package.json"))
        .filter((filename) => existsSync(filename))
        .map((filename) => JSON.parse(readFileSync(filename, "utf8")) as { name: string; scripts?: { test?: string } })
        .filter((manifest) => manifest.scripts?.test)
        .map((manifest) => manifest.name),
    );
    expect(packages.length).toBeGreaterThan(0);
    expect(packages.filter((name) =>
      !linux.includes("pnpm --filter " + name + " test") &&
      !linux.includes("pnpm --filter " + name + " exec vitest run"),
    )).toEqual([]);
  });

  test("[P1] exercises Windows runtime and packaging boundaries before recording a successful result", () => {
    const workflow = readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8");
    const windows = workflow.slice(workflow.indexOf("  windows_tools_pack_payload_tests:"), workflow.indexOf("  web_workspace_tests:"));
    for (const check of ["tests/projects/file-boundaries.test.ts", "tests/game/export-routes.test.ts", "tests/runtimes/windows-job.test.ts",
      "@openpixo/desktop test", "@openpixo/packaged test"]) {
      expect(windows).toContain(check);
    }
    const identity = JSON.parse(readFileSync(path.join(repoRoot, ".github/config/convergence.json"), "utf8")) as {
      suites: Record<string, string[]>;
    };
    expect(identity.suites["windows-launcher-payload"]).toEqual(
      expect.arrayContaining(["apps/desktop/", "apps/packaged/", "suite://daemon"]),
    );
  });

  test("configuration remains a Linux workflow-control contract", () => {
    const workflow = readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8").replace(/\r\n/g, '\n');
    expect(workflow).toContain("python3 .github/scripts/scopes.py github-output");
    expect(workflow).not.toContain("scripts/scopes.ts");
    expect(workflow).toContain("  ui_p0:\n    name: ${{ matrix.name }}");
    expect(workflow).not.toContain("name: UI P0 (${{ matrix.name }})");
    const windowsPayload = workflow.slice(
      workflow.indexOf("  windows_tools_pack_payload_tests:"),
      workflow.indexOf("  web_workspace_tests:"),
    );
    expect(windowsPayload).not.toMatch(/\.github\/scripts\/(?:scopes|convergence|runners)\.py/);
    expect(workflow).not.toContain("  terminal_scene:");
  });
});

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("[P0] requires explicit signing policy and promotes the exact tested build", () => {
  const workflow = readFileSync(new URL("../../../.github/workflows/openpixo-release.yml", import.meta.url), "utf8");
  expect(workflow).toContain("if ($env:ALLOW_UNSIGNED -eq 'true') { $flags += '--allow-unsigned' }");
  expect(workflow).toContain("if ($env:ALLOW_UNSIGNED -ne 'true')");
  expect(workflow).toContain("actions/download-artifact@v4");
  expect(workflow).toContain("$candidate.head_sha -ne (git rev-parse HEAD)");
  expect(workflow).toMatch(/Build Windows NSIS[^\n]+\n\s+if: .* !inputs.publish/);
  expect(workflow).not.toContain("--expr");
  expect(workflow).toContain("github.repository == vars.PIXO_REPOSITORY");
  expect(workflow).toContain("github.ref == format('refs/tags/v{0}', inputs.version)");
  expect(workflow).toContain("PIXO_WIN_SIGN_PUBLISHER:");
  expect(workflow).toContain("throw 'Windows signing is required");
  const start = workflow.indexOf("- name: Generate metadata");
  const end = workflow.indexOf("- name: Preview upload", start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const metadata = workflow.slice(start, end);
  expect(metadata).toContain("PIXO_UPDATE_SIGNING_KEY_FILE");
  expect(metadata).toContain("finally {");
  expect(metadata).toContain("Remove-Item -LiteralPath $keyFile");
  expect(workflow.slice(0, start) + workflow.slice(end)).not.toContain("OPENPIXO_UPDATE_SIGNING_KEY_BASE64");
});

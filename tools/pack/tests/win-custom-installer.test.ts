import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { ToolPackConfig } from "@/config/index.js";
import { buildCustomWinNsisInstaller } from "@/win/custom-installer.js";
import { resolveWinPaths } from "@/win/paths.js";

// Inspect generated NSIS without invoking an installed compiler or modifying
// its language cache. A shell script named .exe is not a Windows executable.
vi.mock('@/win/nsis.js', () => ({ ensureNsisPersianLanguageAlias: async () => undefined }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  const { writeFile } = await import('node:fs/promises');
  const execFile = Object.assign(() => { throw new Error('Use the async compiler fixture'); }, {
    [promisify.custom]: async (_command: string, args: string[]) => {
      const output = args.find(arg => arg.startsWith('/DOUTPUT_EXE='))?.slice('/DOUTPUT_EXE='.length);
      if (output) await writeFile(output, 'fixture installer');
      return { stdout: '', stderr: '' };
    },
  });
  return { ...actual, execFile };
});

const BUILD_HOST_NSIS_LOG_PATH = "D:\\a\\_temp\\tools-pack\\logs\\nsis.log";
const PORTABLE_NSIS_LOG_DIR = "$TEMP\\OpenPixo\\test-namespace";
const PORTABLE_NSIS_LOG_PATH = `${PORTABLE_NSIS_LOG_DIR}\\nsis.log`;

function createConfig(root: string, portable: boolean): ToolPackConfig {
  return {
    appVersion: "1.2.3",
    containerized: false,
    electronBuilderCliPath: "/unused/electron-builder",
    electronDistPath: "/unused/electron",
    electronVersion: "0.0.0",
    macCompression: "normal",
    requireOpenCode: false,
    namespace: "test-namespace",
    platform: "win",
    portable,
    removeData: false,
    removeLogs: false,
    removeProductUserData: false,
    removeSidecars: false,
    roots: {
      cacheRoot: join(root, "cache"),
      output: {
        appBuilderRoot: join(root, "out", "builder"),
        namespaceRoot: join(root, "out", "win", "namespaces", "test-namespace"),
        platformRoot: join(root, "out", "win"),
        root: join(root, "out"),
      },
      runtime: {
        namespaceBaseRoot: join(root, "runtime", "win", "namespaces"),
        namespaceRoot: join(root, "runtime", "win", "namespaces", "test-namespace"),
      },
      toolPackRoot: join(root, "tools-pack"),
    },
    signed: false,
    silent: true,
    to: "nsis",
    webOutputMode: "standalone",
    workspaceRoot: root,
  };
}

function nsisFunction(script: string, name: string): string {
  const start = script.indexOf(`Function ${name}\n`);
  if (start < 0) throw new Error(`missing NSIS function: ${name}`);
  const end = script.indexOf("\nFunctionEnd", start);
  if (end < 0) throw new Error(`unterminated NSIS function: ${name}`);
  return script.slice(start, end);
}

async function writeFakeMakensis(root: string): Promise<void> {
  const command = join(
    root,
    "node_modules",
    ".cache",
    "electron-builder",
    "nsis",
    "nsis-3.0.4.1-nsis-3.0.4.1",
    "makensis.exe",
  );
  await mkdir(dirname(command), { recursive: true });
  await writeFile(
    command,
    `#!/bin/sh
output=""
for arg in "$@"; do
  case "$arg" in
    /DOUTPUT_EXE=*) output="\${arg#/DOUTPUT_EXE=}" ;;
  esac
done
test -n "$output" || exit 2
: > "$output"
`,
    "utf8",
  );
  await chmod(command, 0o755);
}

async function generateInstallerScript(root: string, portable: boolean, appVersion = "1.2.3"): Promise<string> {
  await writeFakeMakensis(root);
  const config = createConfig(root, portable);
  config.appVersion = appVersion;
  const paths = { ...resolveWinPaths(config), nsisLogPath: BUILD_HOST_NSIS_LOG_PATH };
  const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
  if (platformDescriptor == null) throw new Error("process.platform descriptor is unavailable");

  Object.defineProperty(process, "platform", { ...platformDescriptor, value: "win32" });
  try {
    await buildCustomWinNsisInstaller(config, paths);
  } finally {
    Object.defineProperty(process, "platform", platformDescriptor);
  }
  return readFile(paths.installerScriptPath, "utf8");
}

describe("buildCustomWinNsisInstaller logging", () => {
  it("prepares and verifies a replacement before touching an existing installation", async () => {
    const root = await mkdtemp(join(tmpdir(), "nsis-stage-"));
    try {
      const script = await generateInstallerScript(root, true);
      const install = script.slice(script.indexOf('Section "Install"'), script.indexOf('Section "Uninstall"'));
      expect(install.includes("Call RemoveInstallDir")).toBe(false);
      expect(install.match(/"-o\$StageDir"/g)).toHaveLength(2);
      const verify = install.indexOf("Call VerifyStagedInstallation");
      const backup = install.indexOf('Rename "$INSTDIR" "$BackupDir"');
      const activate = install.indexOf('Rename "$StageDir" "$INSTDIR"');
      expect(verify).toBeGreaterThan(install.indexOf("payload overlay extraction exit"));
      expect(backup).toBeGreaterThan(verify);
      expect(activate).toBeGreaterThan(backup);
      expect(install.indexOf('Rename "$BackupDir" "$INSTDIR"')).toBeGreaterThan(activate);
      expect(install.includes('RMDir /r "$BackupDir"')).toBe(false);
      expect(install.includes('StrCpy $BackupDir "$INSTDIR.previous"')).toBe(true);
      expect(install.includes('Rename "$INSTDIR.previous" "$RetiredDir"')).toBe(true);
      expect(install.indexOf('RMDir /r "$RetiredDir"')).toBeGreaterThan(activate);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("does not give Beta ownership of the Stable invite protocol", async () => {
    const root = await mkdtemp(join(tmpdir(), "nsis-channel-"));
    try {
      const script = await generateInstallerScript(root, true, "1.2.3-beta.1");
      expect(script.includes('HKCU "Software\\Classes\\openpixo"')).toBe(false);
      expect(script.includes('HKCU "Software\\Classes\\openpixo-beta"')).toBe(true);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("uses the same runtime-writable log path for portable install and uninstall", async () => {
    const root = await mkdtemp(join(tmpdir(), "openpixo-win-custom-installer-"));
    try {
      const script = await generateInstallerScript(root, true);
      const installerLogger = nsisFunction(script, "LogInstallerEvent");
      const uninstallerLogger = nsisFunction(script, "un.LogInstallerEvent");

      for (const logger of [installerLogger, uninstallerLogger]) {
        expect(logger).toContain(`CreateDirectory "${PORTABLE_NSIS_LOG_DIR}"`);
        expect(logger).toContain(`FileOpen $1 "${PORTABLE_NSIS_LOG_PATH}" a`);
      }
      expect(script).not.toContain(BUILD_HOST_NSIS_LOG_PATH);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("retains tools-pack log readback for non-portable install and uninstall", async () => {
    const root = await mkdtemp(join(tmpdir(), "openpixo-win-custom-installer-"));
    try {
      const script = await generateInstallerScript(root, false);

      expect(nsisFunction(script, "LogInstallerEvent")).toContain(`FileOpen $1 "${BUILD_HOST_NSIS_LOG_PATH}" a`);
      expect(nsisFunction(script, "un.LogInstallerEvent")).toContain(`FileOpen $1 "${BUILD_HOST_NSIS_LOG_PATH}" a`);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});

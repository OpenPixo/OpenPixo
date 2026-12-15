import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";

import { winResources } from "../resources/index.js";
import { isPrivateConfig } from "./distribution-files.js";
import { verifyWinPublisher } from "./sign.js";
import type { WinBuiltAppManifest, WinPaths } from "./types.js";

const execute = promisify(execFile);

async function digest(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function archivedFiles(root: string): Promise<Set<string>> {
  const files = new Set<string>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = relative(root, join(entry.parentPath, entry.name));
    if (!entry.isFile()) throw new Error(`Unsupported Windows archive entry: ${path}`);
    if (isPrivateConfig(entry.name)) throw new Error("Private configuration in Windows archive: " + path);
    files.add(path);
  }
  if (!files.delete("OpenPixo.exe")) throw new Error("Missing Windows archive executable");
  return files;
}

async function verifyResources(root: string, app: WinBuiltAppManifest): Promise<void> {
  // Include native dependencies and nested node_modules, even when the
  // build cache would normally exclude them from a workspace input hash.
  const [actual, expected] = await Promise.all([archivedFiles(root), archivedFiles(app.unpackedRoot)]);
  for (const entry of expected) {
    if (!actual.delete(entry)) throw new Error(`Missing Windows archive file: ${entry}`);
  }
  if (actual.size) throw new Error(`Unexpected Windows archive file: ${actual.values().next().value}`);
  const entries = expected.values();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const entry of entries) {
      const [a, b] = await Promise.all([digest(join(root, entry)), digest(join(app.unpackedRoot, entry))]);
      if (a !== b) throw new Error(`Windows archive mismatch for ${entry}`);
    }
  }));
}

export async function verifyArchivedApp(root: string, app: WinBuiltAppManifest, signed: boolean): Promise<void> {
  const exe = join(root, "OpenPixo.exe");
  if (signed) await verifyWinPublisher(exe);
  await verifyResources(root, app);
  if (await digest(exe) !== await digest(app.executablePath)) {
    throw new Error("Windows archive executable differs from the distribution executable");
  }
}

/** Check the actual archives on both fresh builds and cache hits. */
export async function verifyWinDistribution(
  paths: WinPaths, app: WinBuiltAppManifest, options: { nsis: boolean; zip: boolean; signed: boolean },
): Promise<void> {
  const tmp = await mkdtemp(join(tmpdir(), "pixo-archive-"));
  const unpack = async (archive: string, target: string) => {
    await execute(winResources.sevenZipExe, ["x", "-y", archive, `-o${target}`], {
      timeout: 15 * 60_000, windowsHide: true,
    });
  };
  const verify = async (root: string) => {
    if (!options.signed) return verifyArchivedApp(root, app, false);
    // Resource stamping invalidates Authenticode. Recover the timestamped
    // bytes from the actual archive instead of separately signing an update.
    const exe = join(root, "OpenPixo.exe");
    await verifyWinPublisher(exe);
    await verifyResources(root, app);
    await copyFile(exe, app.executablePath);
    await verifyWinPublisher(app.executablePath);
  };
  try {
    if (options.zip) {
      await unpack(paths.setupZipPath, join(tmp, "zip"));
      await verify(join(tmp, "zip"));
    }
    if (options.nsis) {
      if (options.signed) await verifyWinPublisher(paths.setupPath);
      await execute(winResources.sevenZipExe, [
        "e", "-y", "-r", paths.setupPath, `-o${tmp}`, "payload-base.7z", "payload-overlay.7z",
      ], { timeout: 15 * 60_000, windowsHide: true });
      await unpack(join(tmp, "payload-base.7z"), join(tmp, "setup"));
      await unpack(join(tmp, "payload-overlay.7z"), join(tmp, "setup"));
      await verify(join(tmp, "setup"));
    }
  } finally {
    await rm(tmp, { force: true, recursive: true });
  }
}

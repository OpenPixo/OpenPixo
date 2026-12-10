import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  STALE_LIFECYCLE_LOCK_AGE_MS,
  withUpdaterLifecycleLock,
} from "../../../src/main/updater/release-lifecycle.js";
import { resolveDesktopUpdaterStoreLayout } from "../../../src/main/updater/store.js";

const roots: string[] = [];
const logger = { error: vi.fn(), warn: vi.fn() };

function makeLayout() {
  const root = mkdtempSync(join(tmpdir(), "pixo-lifecycle-lock-"));
  roots.push(root);
  return resolveDesktopUpdaterStoreLayout(root);
}

async function plantLock(lockRoot: string, owner: Record<string, unknown> | null): Promise<void> {
  await mkdir(lockRoot, { recursive: true });
  if (owner != null) await writeFile(join(lockRoot, "owner.json"), JSON.stringify(owner));
}

function ownerRecord(pid: number, createdAt: Date): Record<string, unknown> {
  return { createdAt: createdAt.toISOString(), owner: "openpixo-updater-lifecycle", pid, version: 1 };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe("updater lifecycle lock", () => {
  it("leaves a lock alone while its owner is alive and the lock is recent", async () => {
    const layout = makeLayout();
    await plantLock(layout.lockRoot, ownerRecord(process.pid, new Date()));
    const task = vi.fn(async () => "ran");

    expect(await withUpdaterLifecycleLock(layout, logger, task)).toBeNull();
    expect(task).not.toHaveBeenCalled();
    expect(existsSync(layout.lockRoot)).toBe(true);
  });

  it("reclaims a lock whose owner process is gone", async () => {
    const layout = makeLayout();
    await plantLock(layout.lockRoot, ownerRecord(2_147_483_647, new Date()));

    expect(await withUpdaterLifecycleLock(layout, logger, async () => "ran")).toBe("ran");
    expect(existsSync(layout.lockRoot)).toBe(false);
  });

  // Windows reuses process ids quickly: a dead owner's id can belong to some
  // other live process, so age is the fallback that still frees the lock.
  it("reclaims a lock older than the safe age even when its owner id is alive", async () => {
    const layout = makeLayout();
    await plantLock(layout.lockRoot, ownerRecord(process.pid, new Date(Date.now() - STALE_LIFECYCLE_LOCK_AGE_MS - 60_000)));

    expect(await withUpdaterLifecycleLock(layout, logger, async () => "ran")).toBe("ran");
    expect(existsSync(layout.lockRoot)).toBe(false);
  });

  it("reclaims an old lock that never got its owner file", async () => {
    const layout = makeLayout();
    await plantLock(layout.lockRoot, null);
    const old = new Date(Date.now() - STALE_LIFECYCLE_LOCK_AGE_MS - 60_000);
    await utimes(layout.lockRoot, old, old);

    expect(await withUpdaterLifecycleLock(layout, logger, async () => "ran")).toBe("ran");
  });

  it("leaves a recent lock without an owner file alone", async () => {
    const layout = makeLayout();
    await plantLock(layout.lockRoot, null);

    expect(await withUpdaterLifecycleLock(layout, logger, async () => "ran")).toBeNull();
    expect(existsSync(layout.lockRoot)).toBe(true);
  });
});
